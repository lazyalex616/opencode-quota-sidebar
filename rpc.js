// RPC contract between the quota-sidebar server part and its terminal and desktop views.
// Plain JSON Schema keeps it free of package imports; the desktop part calls it by id.
// Failures come back as { ok: false, error } so every client shows the same text.
const OBJECT = { type: "object" };
const method = { input: OBJECT, output: OBJECT };

export const QUOTA_RPC = {
  id: "quota",
  methods: {
    // The sidebar view. Calling it also tells the server a client is watching.
    view: method,
    refresh: method,
    // { provider: "copilot" | "cursor", force? }: the account list, filled in by `accounts` events.
    accounts: method,
    // { provider, id }: activate a previously listed account.
    select: method,
    // { provider: "copilot", id, action: "pause" | "resume" | "rename", name? }
    edit: method,
  },
  events: {
    updated: { schema: OBJECT },
    accounts: { schema: OBJECT },
  },
};

export default QUOTA_RPC;
