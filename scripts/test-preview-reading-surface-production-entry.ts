import './browser-page-identity-test-helpers';
import '../webview/src/index';
import { footnoteLinkSurface } from '../webview/src/helpers/uiTheme';

(window as any).__footnoteLinkSurface = footnoteLinkSurface;
