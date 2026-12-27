// Check the optimized module before wasm-split replaces direct calls with
// table lookups. The slots are empty until the second module is installed.
export function checkPairCalls(report, names, reviewed) {
  const available = new Set(Array.from(report.matchAll(/^\d+:(.+)$/gm), match => match[1]));
  const second = new Set();
  for (const name of names.trim().split(/\r?\n/)) {
    if (!available.has(name) || second.has(name)) throw new Error("Missing or repeated pairing function: " + name);
    second.add(name);
  }

  if (!report.includes("digraph call {") || !report.trimEnd().endsWith("\n}")) {
    throw new Error("Missing or incomplete wasm-opt call graph");
  }
  const calls = new Set();
  for (const line of report.split(/\r?\n/)) {
    // Binaryen 134.a includes a sample edge in the graph's key.
    if (!line.includes("->") || line.includes('label = "Direct Call"')) continue;
    const edge = line.match(/^\s*"([^"]+)" -> "([^"]+)"; \/\/ call$/);
    if (!edge || !available.has(edge[1]) || !available.has(edge[2])) {
      throw new Error("Unexpected wasm-opt call graph edge: " + line);
    }
    const [, from, to] = edge;
    if (!second.has(from) && second.has(to)) calls.add(from + " -> " + to);
  }
  if (!calls.size) throw new Error("No direct calls into the pairing module found");

  const changes = [];
  for (const edge of reviewed.trim().split(/\r?\n/)) {
    if (!calls.delete(edge)) changes.push("- " + edge);
  }
  for (const edge of [...calls].sort()) changes.push("+ " + edge);
  if (changes.length) {
    throw new Error("Review calls into the pairing module before updating pair-callers.txt:\n" + changes.join("\n"));
  }
}
