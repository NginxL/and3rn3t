import { describe, expect, it } from 'vitest';
import { GROUPS, KINDS, describeRule } from '../../scripts/cloudflare-zone.mjs';
import { CONFIG_EXPRESSION, configRules } from '../../scripts/zone-config.mjs';
import { HOST, RULE_PREFIX } from '../../scripts/zone-headers.mjs';

describe('the configuration rule', () => {
    const rules = configRules();
    const [ref, rule] = Object.entries(rules)[0];

    it('is ours, and only for the apex host (the zone carries about twenty other apps)', () => {
        expect(Object.keys(rules)).toHaveLength(1);
        expect(ref.startsWith(RULE_PREFIX)).toBe(true);
        expect(CONFIG_EXPRESSION).toBe(`http.host eq "${HOST}"`);
        expect(rule.expression).toBe(CONFIG_EXPRESSION);
    });

    it('turns email obfuscation off and sets nothing else', () => {
        expect(rule.action).toBe('set_config');
        expect(rule.enabled).toBe(true);
        expect(rule.action_parameters).toEqual({ email_obfuscation: false });
    });

    it('is a group the zone script knows how to apply, in the configuration phase', () => {
        expect(GROUPS.config.kind).toBe('ruleset');
        expect(GROUPS.config.phase).toBe('http_config_settings');
        expect(Object.keys(KINDS)).toContain(GROUPS.config.kind);
        expect(GROUPS.config.values()).toEqual(rules);
    });

    it('is described on one line', () => {
        expect(describeRule(rule)).toBe(`when ${CONFIG_EXPRESSION} -> email_obfuscation=false`);
    });
});
