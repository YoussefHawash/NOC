import { execFile } from 'node:child_process';
import { isIP } from 'node:net';
import net from 'node:net';

export interface FirewallPingResult {
  reachable: boolean;
  latencyMs: number | null;
  unavailable: boolean;
  message: string;
}

function invocation(host: string, timeoutSeconds: number): { file: string; args: string[] } {
  if (process.platform === 'win32') {
    return { file: 'ping', args: ['-n', '1', '-w', String(timeoutSeconds * 1000), host] };
  }
  if (process.platform === 'darwin' && isIP(host) === 6) {
    return { file: 'ping6', args: ['-n', '-c', '1', host] };
  }
  if (process.platform === 'darwin') {
    return { file: 'ping', args: ['-n', '-c', '1', '-W', String(timeoutSeconds * 1000), host] };
  }
  return { file: 'ping', args: ['-n', '-c', '1', '-W', String(timeoutSeconds), host] };
}

function parseLatency(output: string): number | null {
  const match = output.match(/time[=<]\s*([\d.]+)\s*ms/i) ?? output.match(/time\s*([\d.]+)\s*ms/i);
  return match?.[1] === undefined ? null : Number(match[1]);
}

/** Runs one ICMP attempt on the API host; no browser network path is involved. */
export function pingFirewall(host: string, timeoutSeconds: number): Promise<FirewallPingResult> {
  const command = invocation(host, timeoutSeconds);
  return new Promise((resolve) => {
    execFile(
      command.file,
      command.args,
      {
        timeout: timeoutSeconds * 1000 + 1000,
        maxBuffer: 32 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error?.code === 'ENOENT') {
          resolve({
            reachable: false,
            latencyMs: null,
            unavailable: true,
            message: 'Ping is not installed on the collector host',
          });
          return;
        }

        const output = `${stdout}\n${stderr}`;
        const latencyMs = parseLatency(output);
        const replied =
          latencyMs !== null ||
          /1\s+(?:packets )?received/i.test(output) ||
          /Received = 1/i.test(output) ||
          /Reply from /i.test(output);

        if (replied) {
          resolve({ reachable: true, latencyMs, unavailable: false, message: 'ICMP reply received' });
          return;
        }

        if (error && !error.killed && typeof error.code === 'string' && !/packet loss|timed out/i.test(output)) {
          resolve({
            reachable: false,
            latencyMs: null,
            unavailable: false,
            message: 'No ICMP reply received',
          });
          return;
        }

        resolve({
          reachable: false,
          latencyMs: null,
          unavailable: false,
          message: error?.killed ? 'Ping timed out' : 'No ICMP reply received',
        });
      },
    );
  });
}

export function probeTcp(host: string, port: number, timeoutSeconds: number): Promise<FirewallPingResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (result: FirewallPingResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutSeconds * 1000);
    socket.once('connect', () => {
      finish({
        reachable: true,
        latencyMs: Date.now() - started,
        unavailable: false,
        message: 'TCP connection established',
      });
    });
    socket.once('timeout', () => {
      finish({ reachable: false, latencyMs: null, unavailable: false, message: 'TCP connection timed out' });
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      const unavailable = error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN';
      const message = unavailable
        ? 'Target could not be resolved'
        : error.code === 'ECONNREFUSED'
          ? 'TCP connection refused'
          : error.code === 'EHOSTUNREACH' || error.code === 'ENETUNREACH'
            ? 'Target network is unreachable'
            : 'TCP connection failed';
      finish({ reachable: false, latencyMs: null, unavailable, message });
    });
  });
}
