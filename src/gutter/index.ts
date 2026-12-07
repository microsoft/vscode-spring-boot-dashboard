import * as vscode from "vscode";
import * as lsp from "vscode-languageclient";
import { BootApp } from "../BootApp";
import { onDidChangeSymbols } from "../controllers/SymbolsController";
import { dashboard } from "../global";
import { StaticBean, StaticEndpoint } from "../models/StaticSymbolTypes";
import { protocol2CodeConverter } from "../symbolUtils";

let DECORATION_TYPE_BEAN: vscode.TextEditorDecorationType;
let DECORATION_TYPE_ENDPOINT: vscode.TextEditorDecorationType;
const disposables: vscode.Disposable[] = [];

function decorateEditor(textEditor: vscode.TextEditor) {
    if (textEditor.document.languageId !== "java") {
        return;
    }

    const key = documentKey(textEditor.document.uri);
    const beans: StaticBean[] = [];
    const endpoints: StaticEndpoint[] = [];
    for (const app of dashboard.appsProvider.manager.getAppList()) {
        const symbols = symbolsByDocument(app)?.get(key);
        beans.push(...(symbols?.beans ?? []).map(b => new StaticBean(b)));
        endpoints.push(...(symbols?.mappings ?? []).map(m => new StaticEndpoint(m)));
    }
    // Also applied when empty, to clear decorations of symbols that are gone.
    setDecorationOptions(textEditor, beans, endpoints);
}

interface DocumentSymbols {
    beans: lsp.SymbolInformation[];
    mappings: lsp.SymbolInformation[];
}

// Keyed by the symbols object of an app, which is replaced on every load.
const symbolsByDocumentCache = new WeakMap<object, Map<string, DocumentSymbols>>();

/**
 * The symbols of an app grouped by document, so that decorating an editor does not have
 * to go through the symbols of all apps. Symbols can be located anywhere, e.g. in linked
 * source folders, so the location of the app does not tell which documents it covers.
 */
function symbolsByDocument(app: BootApp): Map<string, DocumentSymbols> | undefined {
    if (!app.symbols) {
        return undefined;
    }
    let grouped = symbolsByDocumentCache.get(app.symbols);
    if (!grouped) {
        grouped = groupByDocument(app.symbols);
        symbolsByDocumentCache.set(app.symbols, grouped);
    }
    return grouped;
}

function groupByDocument(symbols: DocumentSymbols): Map<string, DocumentSymbols> {
    const grouped = new Map<string, DocumentSymbols>();
    const symbolsOf = (symbol: lsp.SymbolInformation) => {
        const key = documentKey(vscode.Uri.parse(symbol.location.uri));
        let ofDocument = grouped.get(key);
        if (!ofDocument) {
            ofDocument = { beans: [], mappings: [] };
            grouped.set(key, ofDocument);
        }
        return ofDocument;
    };
    symbols.beans.forEach(b => symbolsOf(b).beans.push(b));
    symbols.mappings.forEach(m => symbolsOf(m).mappings.push(m));
    return grouped;
}

export function documentKey(uri: vscode.Uri): string {
    const path = process.platform === "win32" ? uri.path.toLowerCase() : uri.path;
    return `${uri.scheme.toLowerCase()}://${uri.authority.toLowerCase()}${path}`;
}

export function init(context: vscode.ExtensionContext) {
    DECORATION_TYPE_BEAN = vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        gutterIconPath: vscode.Uri.joinPath(context.extensionUri, "resources", "gutter-bean.svg")
    });
    DECORATION_TYPE_ENDPOINT = vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        gutterIconPath: vscode.Uri.joinPath(context.extensionUri, "resources", "gutter-endpoint.svg")
    });

    disposables.push(vscode.window.onDidChangeVisibleTextEditors((textEditors) => {
        textEditors.forEach(decorateEditor);
    }));
    disposables.push(onDidChangeSymbols(() => vscode.window.visibleTextEditors.forEach(decorateEditor)));
    vscode.window.visibleTextEditors.forEach(decorateEditor);
}

export function dispose() {
    while (disposables.length > 0) {
        disposables.pop()?.dispose();
    }
}

function setDecorationOptions(textEditor: vscode.TextEditor, beans: StaticBean[], mappings: StaticEndpoint[]): void {
    const beanDecorations: vscode.DecorationOptions[] = [];
    const mappingDecorations: vscode.DecorationOptions[] = [];
    const beanLines = beans.map(b => b.location.range.start.line);
    const mappingLines = mappings.map(m => m.location.range.start.line);
    for (let lineNumber = 0; lineNumber < textEditor.document.lineCount; lineNumber++) {
        if (beanLines.includes(lineNumber)) {
            const bean = beans.find(b => b.location.range.start.line === lineNumber);
            if (bean) {
                beanDecorations.push({
                    range: protocol2CodeConverter().asRange(bean.location.range),
                    hoverMessage: getBeanGutterHover(bean)
                });
            }
        } else if (mappingLines.includes(lineNumber)) {
            const mapping = mappings.find(m => m.location.range.start.line === lineNumber);
            if (mapping) {
                mappingDecorations.push({
                    range: protocol2CodeConverter().asRange(mapping.location.range),
                    hoverMessage: getEndpointGutterHover(mapping)
                });
            }
        }
    }
    textEditor.setDecorations(DECORATION_TYPE_BEAN, [...beanDecorations]);
    textEditor.setDecorations(DECORATION_TYPE_ENDPOINT, [...mappingDecorations]);
}

function getBeanGutterHover(bean: StaticBean) {
    const args = [bean];
    const commandUri = vscode.Uri.parse(`command:spring.beans.reveal?${encodeURIComponent(JSON.stringify(args))}`);
    const message = new vscode.MarkdownString(
        `$(telescope)[Reveal In Dashboard](${commandUri})\n\nBean: ${bean.label}`,
        true
    );
    message.isTrusted = true;
    return message;
}

function getEndpointGutterHover(endpoint: StaticEndpoint) {
    const args = [endpoint];
    const commandUri = vscode.Uri.parse(`command:spring.mappings.reveal?${encodeURIComponent(JSON.stringify(args))}`);
    const message = new vscode.MarkdownString(
        `$(telescope)[Reveal In Dashboard](${commandUri})\n\nEndpoint: ${endpoint.label}`,
        true
    );
    message.isTrusted = true;
    return message;
}
