import { spawn } from "node:child_process";

export function execCli(cli: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cli, args, { cwd: process.cwd(), env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    child.once("error", reject);
    let out = "", err = "";
    child.stdout.on("data", (v) => out += v);
    child.stderr.on("data", (v) => err += v);
    child.on("close", (code) => code === 0 ? resolve(out) : reject(new Error(`${cli} ${args[0]} failed (${code}): ${err}`)));
  });
}
