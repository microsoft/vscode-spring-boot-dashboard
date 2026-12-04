// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { BootApp } from "../BootApp";
import { dashboard } from "../global";
import { initialize, requestWorkspaceSymbols } from "../models/stsApi";
import { IndexUpdatedPayload } from "../types/sts-api";

const onDidChangeSymbolsEmitter = new vscode.EventEmitter<BootApp>();

/**
 * Fires after the symbols of an app have been (re)loaded or removed.
 */
export const onDidChangeSymbols = onDidChangeSymbolsEmitter.event;

const pending = new Set<BootApp>();
let loading = false;
let connected: Promise<void> | undefined;

/**
 * Queues (re)loading the statically indexed beans and mappings of the given apps.
 *
 * Apps are loaded one at a time, which keeps the load on the language server bounded
 * in workspaces with many projects, and an app queued again before its turn is loaded
 * only once.
 */
export function loadSymbols(apps: BootApp[]) {
    apps.forEach(app => pending.add(app));
    if (!loading) {
        loadPending();
    }
}

/**
 * Drops the symbols of an app that is no longer part of the workspace.
 */
export function removeSymbols(app: BootApp) {
    pending.delete(app);
    app.symbols = undefined;
    dashboard.beansProvider.removeStatic(app);
    dashboard.mappingsProvider.removeStatic(app);
    onDidChangeSymbolsEmitter.fire(app);
}

async function loadPending() {
    loading = true;
    try {
        await connect();
        while (pending.size > 0) {
            const [app] = pending;
            pending.delete(app);
            try {
                const symbols = await requestWorkspaceSymbols(app.path);
                // The app may have been removed while its symbols were requested.
                if (dashboard.appsProvider.manager.getAppList().includes(app)) {
                    app.symbols = symbols;
                    dashboard.beansProvider.refreshStatic(app, symbols.beans);
                    dashboard.mappingsProvider.refreshStatic(app, symbols.mappings);
                    onDidChangeSymbolsEmitter.fire(app);
                }
            } catch (error) {
                console.warn(`Failed to load symbols of ${app.name}.`, error);
            }
        }
    } catch (error) {
        console.warn("Failed to connect to Spring Tools.", error);
    } finally {
        loading = false;
    }
}

/**
 * Connects to Spring Tools and subscribes to index updates, once. This happens before
 * the first request, so that an app whose index is not built yet when it is loaded
 * gets loaded again as soon as it is. A failed attempt is retried by the next load.
 */
function connect(): Promise<void> {
    connected ??= initialize().then(sts => {
        sts.getSpringIndex?.().onSpringIndexUpdated(onIndexUpdated);
    }, error => {
        connected = undefined;
        throw error;
    });
    return connected;
}

function onIndexUpdated({ affectedProjects }: IndexUpdatedPayload) {
    const names = affectedProjects ?? [];
    const apps = dashboard.appsProvider.manager.getAppList();
    loadSymbols(names.length > 0 ? apps.filter(app => names.includes(app.name)) : apps);
}
