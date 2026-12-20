// Both clients use the same display-only contract. Inputs never select a URL or a login.
const object = { type: "object" };
const method = { input: object, output: object };

export const QUOTA_RPC = {
  id: "quota",
  methods: { view: method, refresh: method },
  events: { updated: { schema: object } },
};

export default QUOTA_RPC;
