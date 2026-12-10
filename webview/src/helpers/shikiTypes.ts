export type RawVscodeTheme = Readonly<{
  name: string;
  type: 'light' | 'dark';
  colors: Readonly<Record<string, string>>;
  tokenColors: readonly unknown[];
}>;

export type ShikiToken = {
  readonly offset: number;
  readonly content: string;
  readonly color?: string;
  readonly fontStyle?: number;
  readonly isStringComment?: boolean;
  readonly scopeNames?: readonly string[];
};
export type ShikiTokenLines = readonly (readonly ShikiToken[])[];
export type ShikiSurface = 'editor' | 'preview' | 'source';

export type ShikiWorkerRequest = {
  readonly id: number;
  /** Supplied once per worker; fetched by the owning Webview, never the worker. */
  readonly wasm?: ArrayBuffer;
  readonly theme: RawVscodeTheme;
  readonly lang: string;
  readonly grammars: readonly unknown[];
  readonly code: string;
};
export type ShikiTokenTransfer = { rows: Uint32Array; tokens: Uint32Array; colors: string[] };
export type ShikiWorkerResponse = { readonly id: number; readonly tokens?: ShikiTokenTransfer; readonly error?: string;
  readonly partial?: boolean; readonly checkpoint?: boolean; readonly fromLine?: number };
