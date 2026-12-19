import { store } from '../store';

export const providers = {
  gemini: { name: 'Google Gemini', models: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'] },
  openai: { name: 'OpenAI', models: ['gpt-4.1-mini', 'gpt-4o-mini', 'gpt-5-mini'] },
  anthropic: { name: 'Anthropic Claude', models: ['claude-haiku-4-5', 'claude-sonnet-4-6', 'claude-haiku-5-5'] },
} as const;
export type Provider = keyof typeof providers;
export interface AiPreferences {
  enabled: boolean;
  provider: Provider;
  model: string;
  token: string;
  remember: boolean;
}

const KEY = 'macrolog.ai';
// Keep native app credentials in memory. Browser persistence is an explicit opt-in.
export const canRemember = !__NATIVE_MOBILE__ && !('__TAURI_INTERNALS__' in window);
const initial = (): AiPreferences => ({
  enabled: false, provider: 'gemini', model: providers.gemini.models[0], token: '', remember: false,
});
export function validModel(provider: Provider, model: string) {
  const prefix = { gemini: /^gemini-/, openai: /^(gpt-|o[1-9](?:-|$))/, anthropic: /^claude-/ }[provider];
  return model.length <= 120 && prefix.test(model) && /^[a-zA-Z0-9._-]+$/.test(model);
}
const validToken = (token: string) => token.length <= 4096 && /^[!-~]+$/.test(token);

function read(): AiPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!saved || !Object.hasOwn(providers, saved.provider)) return initial();
    const provider: Provider = saved.provider;
    const enabled = saved.enabled === true;
    const remember = enabled && canRemember && saved.remember === true;
    return {
      enabled, provider,
      model: typeof saved.model === 'string' && validModel(provider, saved.model) ? saved.model : providers[provider].models[0],
      remember,
      token: remember && typeof saved.token === 'string' && validToken(saved.token) ? saved.token : '',
    };
  } catch {
    return initial();
  }
}

export const aiPreferences = store(read());

export function setAiPreferences(changes: Partial<AiPreferences>) {
  const before = aiPreferences.get();
  const next = { ...before, ...changes };
  if (next.provider !== before.provider) {
    next.model = providers[next.provider].models[0];
    next.token = '';
    next.remember = false;
  }
  if (!next.enabled) {
    next.token = '';
    next.remember = false;
  }
  if (!validModel(next.provider, next.model) || (next.token && (!validToken(next.token) || next.model.includes(next.token)))) {
    throw new Error('invalid');
  }
  next.remember = canRemember && next.remember;
  const { token, ...prefs } = next;
  localStorage.setItem(KEY, JSON.stringify(next.remember && token ? { ...prefs, token } : prefs));
  aiPreferences.set(next);
}

export function clearAiPreferences() {
  aiPreferences.set(initial());
  localStorage.removeItem(KEY);
}

window.addEventListener('storage', (event) => {
  if (event.key !== KEY && event.key !== null) return;
  const before = aiPreferences.get();
  const next = read();
  // Keep the tab's own session key when only its model preference changed elsewhere.
  if (event.key === KEY && next.enabled && !next.remember && !before.remember && next.provider === before.provider) {
    next.token = before.token;
  }
  aiPreferences.set(next);
});
