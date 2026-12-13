import {
  decodeStoredPreviewPresetPreferences, editablePreviewPresetPreference, isPreviewPresetId,
  type PreviewPresetDefinition, type PreviewPresetId, type PreviewPresetPreference,
  type PreviewPresetPreferencePatch, type PreviewPresetPreferences
} from '../foundation/previewPresets';
import { PREVIEW_APPEARANCE_SETTING_KEY, type AppearanceSettingsStore } from './appearanceSettings';

export const PREVIEW_PRESET_PREFERENCES_STATE_KEY = 'previewPresetPreferences';

/** Retire old themes only after any shared choice has been saved. Safe to retry after interruption. */
export async function migratePreviewPresetThemes(
  store: AppearanceSettingsStore,
  selected: unknown,
  getPreset: (id: PreviewPresetId) => PreviewPresetDefinition | undefined
): Promise<void> {
  const saved = decodeStoredPreviewPresetPreferences(store.readLegacy(PREVIEW_PRESET_PREFERENCES_STATE_KEY));
  if (!saved?.legacyThemes.size) return;
  if (isPreviewPresetId(selected) && selected !== 'default' && !store.readConfiguration(PREVIEW_APPEARANCE_SETTING_KEY).explicit) {
    const theme = saved.legacyThemes.get(selected);
    const control = getPreset(selected)?.controls.appearance;
    if ((theme === 'dark' || theme === 'light') && control?.mode === 'editable' && control.options?.includes(theme)) {
      await store.updateConfiguration(PREVIEW_APPEARANCE_SETTING_KEY, theme);
    }
  }
  await store.updateLegacy(PREVIEW_PRESET_PREFERENCES_STATE_KEY, saved.preferences);
}

/** One owner per extension instance. Reads wait for pending writes; failed writes leave the last saved state intact. */
export function createPreviewPresetPreferences(dependencies: {
  readStored: () => unknown;
  writeStored: (preferences: PreviewPresetPreferences) => PromiseLike<void>;
  getPreset: (id: PreviewPresetId) => PreviewPresetDefinition | undefined;
}) {
  const stored = dependencies.readStored();
  let preferences = stored === undefined ? undefined : decodeStoredPreviewPresetPreferences(stored)?.preferences ?? {};
  let pending: Promise<void> = Promise.resolve();
  return {
    async read(): Promise<PreviewPresetPreferences | undefined> {
      await pending;
      return preferences === undefined ? undefined : structuredClone(preferences);
    },
    update(preset: PreviewPresetId, preference: PreviewPresetPreferencePatch, initialPreference: PreviewPresetPreference, onlyIfMissing = false): Promise<void> {
      const operation = pending.then(async () => {
        if (onlyIfMissing && preferences?.[preset]) return;
        // Default already has a configuration owner. Never introduce a second authority for it.
        const definition = preset === 'default' ? undefined : dependencies.getPreset(preset);
        if (!definition) return;
        const patch = editablePreviewPresetPreference(definition, preference);
        if (!Object.keys(patch).length) return;
        const next = { ...preferences, [preset]: {
          contentWidth: definition.defaults.contentWidth,
          ...editablePreviewPresetPreference(definition, initialPreference),
          ...preferences?.[preset], ...patch
        } };
        // The initial snapshot only seeds missing fields; stale panels can change one field without overwriting others.
        await dependencies.writeStored(next);
        preferences = next;
      });
      pending = operation.catch(() => {});
      return operation;
    }
  };
}
