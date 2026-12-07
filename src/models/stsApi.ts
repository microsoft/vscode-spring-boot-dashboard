// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as cp from "child_process";
import * as os from "os";
import * as path from 'path';
import { promisify } from "util";
import * as vscode from 'vscode';
import { ExtensionAPI } from "../types/sts-api";
import * as lsp from "vscode-languageclient";

const execFile = promisify(cp.execFile);

export let stsApi: ExtensionAPI | undefined;

/**
 * The oldest Spring Tools version the dashboard works with: 2.5.0 added the `projectName:`
 * query parameter used to request the static symbols of a project.
 */
export const MIN_STS_VERSION = "2.5.0";

// A failed activation is retried, but the version warning should only be shown once.
let versionWarningShown = false;

// Older versions do not understand the `projectName:` query parameter.
let staticSymbolsSupported = true;

export async function initialize(): Promise<ExtensionAPI> {
    if (stsApi === undefined) {
        const stsExt = vscode.extensions.getExtension<ExtensionAPI>("vmware.vscode-spring-boot");
        if (!stsExt) {
            throw new Error("Extension vmware.vscode-spring-boot not enabled.");
        }
        const version: string = stsExt.packageJSON.version;
        staticSymbolsSupported = !isOlderVersion(version, MIN_STS_VERSION);
        if (!staticSymbolsSupported && !versionWarningShown) {
            versionWarningShown = true;
            // Live data keeps working, so this does not stop the dashboard.
            vscode.window.showErrorMessage(`Spring Boot Dashboard requires Spring Boot Tools ${MIN_STS_VERSION} or newer to show static beans and endpoints, but ${version} is installed.`);
        }
        stsApi = await stsExt.activate();
        return stsApi;
    } else {
        return stsApi;
    }
}

export async function getBeansDependingOn(processKey: string, beanName: string) {
    const beans = await stsApi?.getLiveProcessData({
        processKey,
        endpoint: "beans",
        dependingOn: beanName
    });
    return beans;
}

export async function getBeans(processKey: string) {
    const result = await stsApi?.getLiveProcessData({
        processKey: processKey,
        endpoint: "beans"
    });
    return result;
}

export async function getBeanDetail(processKey: string, beanName: string) {
    const bean = await stsApi?.getLiveProcessData({
        processKey,
        endpoint: "beans",
        beanName
    });
    return bean;
}

export async function getMappings(processKey: string) {
    const result = await stsApi?.getLiveProcessData({
        processKey: processKey,
        endpoint: "mappings"
    });
    return result;
}

export async function getGcPausesMetrics(processKey: string) {
    if (typeof stsApi?.getLiveProcessMetricsData === "function") {
        return await stsApi.getLiveProcessMetricsData({
            processKey: processKey,
            endpoint: "metrics",
            metricName: "gcPauses"
        });
    }
    return "";
}

export async function getMemoryMetrics(processKey: string, memory: string) {
    if (typeof stsApi?.getLiveProcessMetricsData === "function") {
        return await stsApi.getLiveProcessMetricsData({
            processKey: processKey,
            endpoint: "metrics",
            metricName: memory
        });
    }
    return "";
}

export async function refreshMetrics(processKey: string, metricName: string) {
    if (typeof stsApi?.refreshLiveProcessMetricsData === "function") {
        await stsApi?.refreshLiveProcessMetricsData({
            processKey: processKey,
            endpoint: "metrics",
            metricName: metricName,
        });
    }
    return "";
}

export async function getPort(processKey: string) {
    const result = await stsApi?.getLiveProcessData({
        processKey: processKey,
        endpoint: "port"
    });
    return result;
}

export async function getContextPath(processKey: string) {
    const result = await stsApi?.getLiveProcessData({
        processKey: processKey,
        endpoint: "contextPath"
    });
    return result;
}

export async function getProperties(processKey: string) {
    const result = await stsApi?.getLiveProcessData({
        processKey: processKey,
        endpoint: "properties"
    });
    return result;
}

export async function refreshLiveProcessData(processKey: string, endpoint?: string) {
    return await stsApi?.refreshLiveProcessData(<any> {
        processKey,
        endpoint
    });
}

// workaround before livedata carries location
/**
 * @param beanType full qualified name of a class
 */
export async function getUrlOfBeanType(beanType: string) {
    const bindingKey = `L${beanType.replace(/\./g, "/")};`;
    const uriString = await vscode.commands.executeCommand<string>("java.execute.workspaceCommand",
        "sts.java.javadocHoverLink", {
            bindingKey,
            lookInOtherProjects: true
        }
    );
    return uriString;
}

/**
 * below are workaround for spring-tools v1.33 as `processKey` equals to `pid`.
 */
export function getPid(processKey: string) {
    return processKey.split(" - ")?.[0];
}

export async function getMainClass(processKey: string) {
    const mainClass = processKey.split(" - ")?.[1];
    if (!mainClass) {
        const pid = getPid(processKey);
        return await getMainClassFromPid(pid);
    }
    return mainClass;
}

async function getMainClassFromPid(pid: string) {
    // workaround: parse output from  `jps -l`
    const jreHome = await getJreHome();
    if (jreHome) {
        const jpsExecRes = await execFile(path.join(jreHome, "bin", "jps"), ["-l"]);
        const targetLine = jpsExecRes.stdout.split(os.EOL).find(line => line.startsWith(pid));
        if (targetLine) {
            const segments = targetLine.trim().split(/\s+/);
            return segments[segments.length - 1];
        }
    }

    return "";
}

async function getJreHome() {
    const javaExt = vscode.extensions.getExtension("redhat.java");
    if (!javaExt) {
        return undefined;
    }
    return javaExt.exports.javaRequirement?.tooling_jre;
}

/**
 * The statically indexed beans and mappings of a project, including the ones located
 * in linked source folders. Requires Spring Tools 2.5.0, which added `projectName:`.
 */
export async function requestWorkspaceSymbols(projectName: string): Promise<{
    beans: lsp.SymbolInformation[],
    mappings: lsp.SymbolInformation[]
}> {
    // An older Spring Tools would take the query parameter for symbol text and return
    // unrelated symbols, or none; the version warning already told the user why.
    if (!staticSymbolsSupported) {
        return { beans: [], mappings: [] };
    }
    // Spring Tools ends the project name at the first "?" and has no way to escape it, so
    // such a name would be cut short and match another project, or none.
    if (projectName.includes("?")) {
        console.warn(`Cannot request the static symbols of project "${projectName}": Spring Tools does not support "?" in project names.`);
        return { beans: [], mappings: [] };
    }
    const filter = `projectName:${projectName}?`;
    const beans = await stsApi?.client.sendRequest<lsp.SymbolInformation[]>("workspace/symbol", { "query": `${filter}@+` }) ?? [];
    const mappings = await stsApi?.client.sendRequest<lsp.SymbolInformation[]>("workspace/symbol", { "query": `${filter}@/` }) ?? [];

    return {
        beans,
        mappings
    };
}

export async function requestWorkspaceSymbolsByQuery(query: string): Promise<lsp.SymbolInformation[]> {
    const res = await stsApi?.client.sendRequest<lsp.SymbolInformation[]>("workspace/symbol", { "query": query }) ?? [];
    return res;
}

export async function getActiveProfiles(processKey: string) {
    const result = await stsApi?.getLiveProcessData({
        processKey: processKey,
        endpoint: "profiles"
    }) as string[];
    
    return result;
}

/**
 * Compares the numeric `major.minor.patch` parts, e.g. `2.5.2026120300` is not older than `2.5.0`.
 */
export function isOlderVersion(version: string, minimum: string): boolean {
    const actual = version.split(".").map(part => parseInt(part, 10) || 0);
    const required = minimum.split(".").map(part => parseInt(part, 10) || 0);
    for (let i = 0; i < required.length; i++) {
        const part = actual[i] ?? 0;
        if (part !== required[i]) {
            return part < required[i];
        }
    }
    return false;
}
