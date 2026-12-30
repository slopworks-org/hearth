// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import type { KnipConfig } from "knip";

const config: KnipConfig = {
  entry: [
    // The SPA is reached via index.html -> <script src="/src/main.tsx">;
    // knip does not follow the HTML hop, so name the React entry directly.
    "src/main.tsx",
    "test/**/*.test.ts",
  ],
  project: [
    "server/**/*.ts",
    "src/**/*.{ts,tsx,css}",
    "scripts/**/*.ts",
    "test/**/*.ts",
  ],
};

export default config;
