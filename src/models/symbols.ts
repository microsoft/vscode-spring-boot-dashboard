// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { Endpoint } from "../views/mappings";
import { StaticBean, StaticEndpoint } from "./StaticSymbolTypes";
import { requestWorkspaceSymbolsByQuery } from "./stsApi";

export async function navigateToLocation(symbol: StaticEndpoint | StaticBean | Endpoint) {
    let location;
    if (symbol instanceof StaticBean || symbol instanceof StaticEndpoint) {
        location = symbol.location;
    } else if (symbol.corresponding) {
        location = symbol.corresponding.location;
    } else {
        const query = `@${symbol.pattern} -- ${symbol.method}`; // workaround to query symbols
        const symbols = await requestWorkspaceSymbolsByQuery(query);
        if (symbols.length > 0) {
            const exactMatched = symbols.find(s => query === s.name);
            if (exactMatched) {
                location = exactMatched.location;
            } else {
                location = symbols[0].location;
            }
        }
    }

    if (!location) {
        return;
    }

    const {uri, range} = location;
    await vscode.commands.executeCommand("vscode.open", vscode.Uri.parse(uri), { preserveFocus: true, selection: range});
}
