// Types of pipe-client.mjs.

import type net from "node:net";
import type http from "node:http";

/** The content of the address file, `hameau.sock` under Windows. */
export interface Address {
  v: 1;
  /** `\\.\pipe\hameau-` and 32 hexadecimal digits, new at each start. */
  pipe: string;
  /** 32 bytes in base64url. Never logged, never sent. */
  key: string;
  pid: number;
}
type Secret = Pick<Address, "pipe" | "key">;

export interface ConnectOptions {
  /** From opening the connection to the daemon's proof checked. */
  timeoutMs?: number;
  /** Give up at once if the process that wrote the address is gone (the hook). */
  checkPid?: boolean;
}
type Done = (error: Error | null, sock?: net.Socket) => void;

export const CLIENT_TIMEOUT_MS: number;
export function isPipePath(file: string): boolean;
export function parseAddress(text: string): Address | null;
export function readAddress(file: string): Address | null;
export function newNonce(): string;
export function proof(side: "server" | "client", address: Secret, cn: string, sn: string): string;
export function sameProof(given: string, expected: string): boolean;
export function readLines(sock: net.Socket, onLine: (line: string, rest: Buffer) => boolean | void, fail: () => void): () => void;
export function hello(cn: string): string;
export function parseHello(line: string): string | null;
export function proveToDaemon(sock: net.Socket, address: Secret, timeoutMs: number, done: Done): void;
export function pidAlive(pid: number): boolean;
export function connectDaemon(file: string, options: ConnectOptions, done: Done): void;
export function daemonAnswers(file: string, timeoutMs?: number): Promise<boolean>;
export function daemonTransport(file: string, options?: ConnectOptions, platform?: NodeJS.Platform): Pick<http.RequestOptions, "socketPath" | "createConnection">;
