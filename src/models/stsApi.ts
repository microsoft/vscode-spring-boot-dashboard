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

export async function initialize(): Promise<ExtensionAPI> {
    if (stsApi === undefined) {
        const stsExt = vscode.extensions.getExtension<ExtensionAPI>("vmware.vscode-spring-boot");
        if (!stsExt) {
            throw new Error("Extension vmware.vscode-spring-boot not enabled.");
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
 * The `locationPrefix:` for a project location URI, in the form in which Spring Tools
 * writes document URIs: Java's `new URI("file", "", path, null).toASCIIString()`.
 *
 * Spring Tools matches the prefix against them as a plain string. VS Code writes URIs
 * differently, e.g. `file:///d%3A/...` instead of `file:///D:/...` on Windows, so its own
 * URIs would match nothing. The drive letter is kept as given, because the location and
 * the document URIs both come from the project location in JDT.
 *
 * The trailing slash keeps a project from also matching a sibling "<name>-other".
 *
 * TODO: Remove once Spring Tools compares the prefix as a path rather than a string.
 */
export function toLocationPrefix(location: string): string {
    const path = vscode.Uri.parse(location).path
        .split("/")
        // Java leaves these reserved characters unencoded in a path.
        .map(segment => encodeURIComponent(segment).replace(/%(3A|3B|40|26|3D|2B|24|2C)/gi, decodeURIComponent))
        .join("/");
    return `file://${path.endsWith("/") ? path : `${path}/`}`;
}

export async function requestWorkspaceSymbols(projectPath?: string): Promise<{
    beans: lsp.SymbolInformation[],
    mappings: lsp.SymbolInformation[]
}> {
    const filter = projectPath ? `locationPrefix:${toLocationPrefix(projectPath)}?` : "";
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