/**
 * Looks a host up through public DNS when the computer's own DNS cannot find it.
 *
 * Some networks, such as a phone hotspot, have DNS servers that now and then fail to answer (ENOTFOUND or
 * EAI_AGAIN) although the internet itself works. The database, Gmail and Drive are then all "not found". Every
 * connection Node opens looks its host up through dns.lookup, so wrapping it covers them all. The computer's
 * own answer is always tried first and used whenever it comes; only a failed lookup goes to public DNS.
 */
import dns from "dns";
import net from "net";

const publicServers = ["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111", "2001:4860:4860::8888"];
const unanswered = new Set(["ENOTFOUND", "EAI_AGAIN", "ETIMEOUT", "ESERVFAIL", "ECONNREFUSED"]);

type Callback = (error: NodeJS.ErrnoException | null, address?: string | dns.LookupAddress[], family?: number) => void;
type Lookup = (hostname: string, options: dns.LookupOptions, callback: Callback) => void;

let installed = false;

/** Wraps dns.lookup. The system lookup can be given, to test the fallback. */
export function installDnsFallback(system: Lookup = dns.lookup as unknown as Lookup): void {
  if (installed) return;
  installed = true;
  const resolver = new dns.Resolver({ timeout: 4000, tries: 2 });
  resolver.setServers(publicServers);
  const announced = new Set<string>();

  function lookup(hostname: string, given: unknown, maybeCallback?: Callback): void {
    const callback = (typeof given === "function" ? given : maybeCallback) as Callback;
    const options: dns.LookupOptions = typeof given === "number" ? { family: given } : typeof given === "object" && given ? given as dns.LookupOptions : {};
    system(hostname, options, (error, address, family) => {
      if (!error || !unanswered.has(String(error.code)) || net.isIP(hostname) || hostname === "localhost") {
        callback(error, address, family);
        return;
      }
      const ipv6 = options.family === 6;
      const done = (failure: Error | null, found: string[]) => {
        if (failure || found.length === 0) {
          callback(error, address, family);
          return;
        }
        if (!announced.has(hostname)) {
          announced.add(hostname);
          console.warn(`This network's DNS could not find ${hostname} (${error.code}); using public DNS for it instead.`);
        }
        const kind = ipv6 ? 6 : 4;
        if (options.all) callback(null, found.map((item) => ({ address: item, family: kind })));
        else callback(null, found[0], kind);
      };
      if (ipv6) resolver.resolve6(hostname, done);
      else resolver.resolve4(hostname, done);
    });
  }

  (dns as unknown as { lookup: unknown }).lookup = lookup;
}
