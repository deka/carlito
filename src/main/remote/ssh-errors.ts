/**
 * Turns what `ssh` prints when a connection fails into a sentence saying what
 * went wrong and what to do about it, followed by ssh's own line so the cause
 * can still be searched for.
 */

interface Explanation {
  pattern: RegExp;
  explain: (host: string) => string;
}

/** Most specific first: ssh often prints several of these lines for one failure. */
const explanations: Explanation[] = [
  {
    pattern: /REMOTE HOST IDENTIFICATION HAS CHANGED/i,
    explain: (host) =>
      `The host key of ${host} has changed since you last connected. If that is expected (the machine was reinstalled), remove the old key with "ssh-keygen -R <address>" and run "ssh ${host}" once in a terminal.`,
  },
  {
    pattern: /Host key verification failed|No \S+ host key is known/i,
    explain: (host) =>
      `${host} is not in your known hosts yet: run "ssh ${host}" once in a terminal to check and accept its host key.`,
  },
  {
    pattern: /Bad owner or permissions on/i,
    explain: () => 'ssh refuses your SSH config because others can write to it: run "chmod 600 ~/.ssh/config".',
  },
  {
    pattern: /UNPROTECTED PRIVATE KEY FILE/i,
    explain: () => 'ssh ignores your private key because others can read it: run "chmod 600" on the key file.',
  },
  {
    pattern: /Bad configuration option|Unsupported option|line \d+: /i,
    explain: () => 'ssh could not read your SSH config: fix the line it names in ~/.ssh/config.',
  },
  {
    pattern: /Could not resolve hostname/i,
    explain: (host) =>
      `Unknown host ${host}: check the name, or add a Host entry for it in ~/.ssh/config.`,
  },
  {
    pattern: /Too many authentication failures/i,
    explain: (host) =>
      `ssh offered too many keys to ${host} and was turned away: set IdentityFile and "IdentitiesOnly yes" for it in ~/.ssh/config.`,
  },
  {
    pattern: /Permission denied \(|Authentication failed/i,
    explain: (host) =>
      `${host} refused the login. Carlito cannot type a password or a key passphrase: load your key into the SSH agent ("ssh-add"), or install one on the host with "ssh-copy-id ${host}".`,
  },
  {
    pattern: /Connection refused/i,
    explain: (host) =>
      `${host} refused the connection: no SSH server is listening there, or not on that port (set Port in ~/.ssh/config).`,
  },
  {
    pattern: /No route to host|Network is unreachable/i,
    explain: (host) => `${host} cannot be reached from this network (VPN off?).`,
  },
  {
    pattern: /Connection timed out|Operation timed out|timed out during banner exchange/i,
    explain: (host) =>
      `${host} did not answer: it may be turned off, unreachable from this network (VPN off?) or behind a firewall.`,
  },
  {
    pattern: /kex_exchange_identification|Connection closed by|Connection reset by/i,
    explain: (host) =>
      `${host} closed the connection before login: its SSH server may be overloaded, or blocking this address (firewall, fail2ban).`,
  },
  {
    pattern: /ProxyCommand|stdio forwarding failed|channel \d+: open failed/i,
    explain: (host) => `The jump host (ProxyJump / ProxyCommand) used to reach ${host} could not connect.`,
  },
];

/** Lines ssh prints on success too, which say nothing about a failure. */
function isNoise(line: string): boolean {
  return (
    line.startsWith('Warning: Permanently added') ||
    line.startsWith('** ') ||
    line.startsWith('Pseudo-terminal will not be allocated') ||
    line.startsWith('debug')
  );
}

function meaningfulLines(stderr: string): string[] {
  return stderr
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !isNoise(line));
}

/**
 * Why ssh failed to reach `host`, from its stderr: an explanation with a hint
 * when the failure is a known one, then ssh's last line. `fallback` when ssh
 * said nothing.
 */
export function describeSshFailure(stderr: string, host: string, fallback: string): string {
  const lines = meaningfulLines(stderr);
  if (lines.length === 0) return fallback;
  const text = lines.join('\n');
  const known = explanations.find(({ pattern }) => pattern.test(text));
  // The line naming the failure, else the last one (ssh ends with the summary).
  const sshLine = (known && lines.find((line) => known.pattern.test(line))) ?? lines[lines.length - 1]!;
  if (!known) return lines.slice(-3).join('\n');
  return `${known.explain(host)}\n(ssh: ${sshLine})`;
}

/** Why ssh itself could not be started. */
export function describeSshSpawnFailure(error: NodeJS.ErrnoException): string {
  if (error.code === 'ENOENT') {
    return 'The ssh command was not found: install the OpenSSH client (package openssh-client on Debian/Ubuntu).';
  }
  return `Could not run ssh: ${error.message}`;
}
