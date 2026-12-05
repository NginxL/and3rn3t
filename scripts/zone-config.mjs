/**
 * The configuration rule for andernet.dev, as a Cloudflare configuration rule (phase
 * http_config_settings). scripts/cloudflare-zone.mjs applies it; this file only says what it is,
 * so the tests can check it without an API.
 *
 * Scrape Shield's Email Address Obfuscation rewrote every mailto: link into
 * /cdn-cgi/l/email-protection#... and injected email-decode.min.js, which writes the address back
 * with innerHTML. It hid nothing (the address is in plain text in the Person JSON-LD and the Copy
 * button's data-copy), the links led to a 404 without JavaScript, and its innerHTML was the only
 * live source of Trusted Types reports, which held up enforcing the CSP (#383, #396).
 *
 * Scoped to the apex host: the zone carries about twenty other apps, and the zone-wide setting is
 * left as it is for them.
 */

import { HOST, RULE_PREFIX } from './zone-headers.mjs';

export const CONFIG_EXPRESSION = `http.host eq "${HOST}"`;

/** The rules, keyed by ref. */
export function configRules() {
  return {
    [`${RULE_PREFIX}no-email-obfuscation`]: {
      description: 'Leave mailto: links as written (no Scrape Shield email obfuscation)',
      expression: CONFIG_EXPRESSION,
      action: 'set_config',
      enabled: true,
      action_parameters: { email_obfuscation: false },
    },
  };
}
