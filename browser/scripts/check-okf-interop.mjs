import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createProjectOkfBundle } from "../src/knowledge/okf-vault.js";

const output = resolve(process.argv[2] || "/tmp/paillasse-okf-fixture");
const { files } = await createProjectOkfBundle({
  project: {
    id: "okf-conformance-fixture",
    title: "pAIllasse OKF conformance fixture",
    description: "A small project bundle used to validate generated OKF v0.3 files."
  },
  resources: [
    {
      id: "protocol-001",
      kind: "document",
      title: "Experimental protocol",
      description: "A project document represented as a Markdown concept.",
      markdown: "# Experimental protocol\n\nThis document is part of the conformance fixture."
    },
    {
      id: "harness-001",
      kind: "harness",
      title: "Example harness",
      summary: "A version-pinned harness definition.",
      nativeContent: JSON.stringify({ schemaVersion: 1, id: "example", version: "1.0.0" }, null, 2),
      nativeExtension: "json"
    }
  ]
});
await rm(output, { recursive: true, force: true });
for (const [path, content] of files) {
  const target = join(output, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
}
process.stdout.write("Generated " + files.size + " OKF files at " + output + "\n");
