import { describe, expect, it } from "vitest";
import {
  mergeModelRows, parseCustomModels, removeCustom, serializeCustomModels, upsertCustom,
} from "./customModels";

describe("custom models", () => {
  it("parses, dedupes and tolerates garbage", () => {
    expect(parseCustomModels(null)).toEqual([]);
    expect(parseCustomModels("not json")).toEqual([]);
    expect(parseCustomModels('{"id":"x"}')).toEqual([]);
    expect(parseCustomModels('[{"id":" a ","name":"A"},{"id":"a"},{"id":""},{"name":"noid"}]'))
      .toEqual([{ id: "a", name: "A" }]);
  });

  it("round-trips through serialize", () => {
    const list = [{ id: "mio-x", name: "Mio X" }];
    expect(parseCustomModels(serializeCustomModels(list))).toEqual(list);
  });

  it("merges customs after live rows without duplicates", () => {
    const rows = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
    const merged = mergeModelRows(rows, [{ id: "b", name: "B2" }, { id: "c", name: "C" }]);
    expect(merged.map((m) => m.id)).toEqual(["a", "b", "c"]);
    expect(merged[1].name).toBe("B");
  });

  it("upserts by id (latest name wins) and removes", () => {
    let list = upsertCustom([], " x ", "");
    expect(list).toEqual([{ id: "x", name: "x" }]);
    list = upsertCustom(list, "x", "X 高级版");
    expect(list).toEqual([{ id: "x", name: "X 高级版" }]);
    expect(removeCustom(list, "x")).toEqual([]);
    expect(upsertCustom(list, "  ", "n")).toEqual(list);
  });
});
