export class PluginRegistry {
  constructor() {
    this.plugins = new Map();
    this.providers = new Map();
  }

  install(plugin) {
    if (!plugin?.id || !plugin?.version || typeof plugin.activate !== "function") {
      throw new TypeError("Invalid WakeCue plugin manifest");
    }
    if (this.plugins.has(plugin.id)) throw new Error(`Plugin is already installed: ${plugin.id}`);

    const context = Object.freeze({
      registerProvider: (capability, provider) => {
        if (!this.providers.has(capability)) this.providers.set(capability, new Map());
        this.providers.get(capability).set(plugin.id, provider);
      }
    });

    plugin.activate(context);
    this.plugins.set(plugin.id, plugin);
  }

  getProvider(capability, preferredId) {
    const providers = this.providers.get(capability);
    if (!providers?.size) return null;
    return preferredId ? providers.get(preferredId) || null : providers.values().next().value;
  }

  list() {
    return [...this.plugins.values()].map(({ id, version, name, capabilities = [] }) => ({ id, version, name, capabilities }));
  }
}
