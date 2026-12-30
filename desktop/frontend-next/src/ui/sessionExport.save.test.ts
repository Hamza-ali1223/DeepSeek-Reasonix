import { afterEach, describe, expect, it, vi } from "vitest";

const saved: { name: string; content: string }[] = [];
vi.mock("../port/host", () => ({
  host: () => ({ saveText: async (name: string, content: string) => (saved.push({ name, content }), "saved") }),
}));
vi.mock("../port/download", () => ({ download: vi.fn() }));

import { saveSessionFile } from "./sessionExport";
import type { TreeSession } from "../port/hub";

afterEach(() => { saved.length = 0; });

const session = { path: "/s/one.jsonl", title: "部署问题", name: "one" } as TreeSession;
const hubOf = (content: string) => ({
  calls: [] as Array<{ path: string; opts?: { format?: "json" | "md"; title?: string } }>,
  async exportSession(path: string, opts?: { format?: "json" | "md"; title?: string }) {
    this.calls.push({ path, opts });
    return { name: "one", content };
  },
});

describe("saving a session", () => {
  it("requests kernel-rendered Markdown directly and saves it verbatim", async () => {
    const md = "# 部署问题\n\n## User\n\n为什么构建失败？\n\n## Assistant\n\n因为缺少一个环境变量。\n\n";
    const hub = hubOf(md);
    await saveSessionFile(hub, session, "md");
    expect(hub.calls).toEqual([{ path: "/s/one.jsonl", opts: { format: "md", title: "部署问题" } }]);
    expect(saved).toEqual([{ name: "部署问题.md", content: md }]);
  });

  it("keeps the whole archive for the JSON export", async () => {
    const archive = JSON.stringify({ format: "reasonix-native-session", version: 2, records: [{ role: "user", content: "hi" }] });
    const hub = hubOf(archive);
    await saveSessionFile(hub, session);
    expect(hub.calls).toEqual([{ path: "/s/one.jsonl", opts: undefined }]);
    expect(saved[0].name).toBe("部署问题.json");
    expect(JSON.parse(saved[0].content).records).toHaveLength(1);
  });
});
