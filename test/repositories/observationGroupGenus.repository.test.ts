import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { observationGroupGenusRepositoryFactory } from "../../src/repositories/observationGroupGenus.repository.js";
import type { ObservationGroupGenus } from "../../src/types.js";

describe("ObservationGroupGenusRepository", () => {
  let tempDir: string;
  let dataFile: string;
  let repository: ReturnType<typeof observationGroupGenusRepositoryFactory>;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), "bird-engine-group-genus-"));
    dataFile = path.join(tempDir, "observationGroupGenus.data.json");
    await writeFile(dataFile, "[]", "utf-8");
    repository = observationGroupGenusRepositoryFactory({ dataDir: tempDir });
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it("adds a relationship once and removes it", async () => {
    const relationship: ObservationGroupGenus = {
      observationGroupId: "group-1",
      genusId: "genus-1",
    };

    await repository.addRelationship("group-1", "genus-1");
    await repository.addRelationship("group-1", "genus-1");
    expect(await repository.getRelationships()).toEqual([relationship]);

    await repository.removeRelationship("group-1", "genus-1");
    expect(await repository.getRelationships()).toEqual([]);
    await expect(readFile(dataFile, "utf-8")).resolves.toBe("[]");
  });

  it("replaces a group's rules with unique inclusive genera and persists them", async () => {
    await repository.addRelationship("group-1", "genus-1", true);
    await repository.addRelationship("group-1", "genus-2");
    await repository.addRelationship("group-2", "genus-3", true);

    await repository.synchronizeRelationships("group-1", [
      "genus-1",
      "genus-1",
      "genus-4",
    ]);

    const expected = [
      { observationGroupId: "group-2", genusId: "genus-3", excluded: true },
      { observationGroupId: "group-1", genusId: "genus-1" },
      { observationGroupId: "group-1", genusId: "genus-4" },
    ];
    expect(await repository.getRelationships()).toEqual(expected);
    expect(JSON.parse(await readFile(dataFile, "utf-8"))).toEqual(expected);
    const reloaded = observationGroupGenusRepositoryFactory({ dataDir: tempDir });
    expect(await reloaded.getRelationships()).toEqual(expected);
  });

  it("clears only the requested group's rules for an empty list", async () => {
    await repository.addRelationship("group-1", "genus-1");
    await repository.addRelationship("group-2", "genus-2");

    await repository.synchronizeRelationships("group-1", []);

    expect(await repository.getRelationships()).toEqual([
      { observationGroupId: "group-2", genusId: "genus-2" },
    ]);
  });

  it("reports synchronization failures", async () => {
    const missingRepository = observationGroupGenusRepositoryFactory({
      dataDir: path.join(tempDir, "missing"),
    });

    await expect(missingRepository.synchronizeRelationships("group-1", ["genus-1"]))
      .rejects.toThrow("Failed to replace genera for observation group group-1");
  });
});
