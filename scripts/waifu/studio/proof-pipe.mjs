// Bounded, local pipe used by Blender. The frames never cross a network socket.
import { createInterface } from "node:readline";
import { once } from "node:events";
import { join } from "node:path";
import { readProofChunk } from "./proof-store.mjs";

const dir = process.argv[2];
for await (const name of createInterface({ input: process.stdin, terminal: false })) {
  if (!/^[a-z0-9-]{1,56}-\d{3,5}\.bin$/.test(name)) throw Error("Invalid block");
  const bytes = readProofChunk(join(dir, name));
  const len = Buffer.alloc(4);
  len.writeUInt32LE(bytes.length);
  process.stdout.write(len);
  if (!process.stdout.write(bytes)) await once(process.stdout, "drain");
}
