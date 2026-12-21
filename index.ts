import { emptyPluginConfigSchema, type OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { nip17Plugin } from "./src/channel.js";
import { setNip17Runtime } from "./src/runtime.js";
import { registerPublishCanvasTool } from "./src/canvas/publish-canvas-tool.js";
import { registerSetExpressionTool } from "./src/set-expression-tool.js";

const plugin = {
  id: "nostr-nip17",
  name: "Nostr (NIP-17)",
  description: "Nostr private DM channel plugin via NIP-17 gift-wrapped encryption",
  configSchema: emptyPluginConfigSchema(),
  register(api: OpenClawPluginApi) {
    setNip17Runtime(api.runtime);
    api.registerChannel({ plugin: nip17Plugin });
    registerSetExpressionTool(api);
    registerPublishCanvasTool(api);
  },
};

export default plugin;
