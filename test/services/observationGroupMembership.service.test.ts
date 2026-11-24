import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import { NotFoundError, ValidationError } from "../../src/errors.js";
import { observationGroupFamilyRepositoryFactory } from "../../src/repositories/observationGroupFamily.repository.js";
import { schemaRef } from "../../src/schema/ids.js";
import { ObservationGroupFamilyRequestSchema } from "../../src/schema/observationGroupFamily.schema.js";
import { ObservationGroupGenusRequestSchema } from "../../src/schema/observationGroupGenus.schema.js";
import { ObservationGroupSpeciesRequestSchema } from "../../src/schema/observationGroupSpecies.schema.js";

describe("Observation group membership", () => {
  let tempDir: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const species = [
    { speciesId: "s1", genusId: "g1" },
    { speciesId: "s2", genusId: "g1" },
    { speciesId: "s3", genusId: "g2" },
    { speciesId: "s4", genusId: "g2" },
    { speciesId: "s5", genusId: "g3" },
    { speciesId: "s6", genusId: "g4" },
  ];

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), "bird-engine-membership-"));
    await Promise.all([
      writeFile(path.join(tempDir, "observationGroups.data.json"), JSON.stringify([
        { observationGroupId: "group-1", name: "One" },
        { observationGroupId: "group-2", name: "Two" },
      ])),
      writeFile(path.join(tempDir, "species.data.json"), JSON.stringify(species)),
      writeFile(path.join(tempDir, "taxon.data.json"), JSON.stringify({
        families: [
          { taxonId: "f1", rank: "family", name: "One" },
          { taxonId: "f2", rank: "family", name: "Two" },
        ],
        genera: [
          { taxonId: "g1", rank: "genus", name: "One", familyId: "f1" },
          { taxonId: "g2", rank: "genus", name: "Two", familyId: "f1" },
          { taxonId: "g3", rank: "genus", name: "Three", familyId: "f2" },
          { taxonId: "g4", rank: "genus", name: "Four", familyId: "f2" },
        ],
        species: [],
      })),
      ...["Family", "Genus", "Species"].map((kind) =>
        writeFile(path.join(tempDir, `observationGroup${kind}.data.json`), "[]"),
      ),
    ]);
    app = await buildApp({ dataFilePath: tempDir });
    app.addSchema(ObservationGroupFamilyRequestSchema);
    app.addSchema(ObservationGroupGenusRequestSchema);
    app.addSchema(ObservationGroupSpeciesRequestSchema);
    for (const kind of ["family", "genus", "species"]) {
      app.post(`/test-${kind}`, {
        schema: { body: { $ref: schemaRef(`observationGroup/${kind}`) } },
      }, async (request) => request.body);
      app.post(`/test-${kind}-request`, {
        schema: { body: { $ref: schemaRef(`observationGroup/${kind}/request`) } },
      }, async (request) => request.body);
    }
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await rm(tempDir, { recursive: true, force: true });
  });

  it("uses the most specific rule and only rules for the requested group", async () => {
    const { observationGroup: group, observationGroupMembership: membership } = app.services;
    await group.addFamilyRelationshipService({ observationGroupId: "group-1", familyId: "f1" });
    await group.addGenusRelationshipService({ observationGroupId: "group-1", genusId: "g1", excluded: true });
    await group.addSpeciesRelationshipService({ observationGroupId: "group-1", speciesId: "s1", excluded: false });
    await group.addSpeciesRelationshipService({ observationGroupId: "group-1", speciesId: "s3", excluded: true });
    await group.addFamilyRelationshipService({ observationGroupId: "group-1", familyId: "f2", excluded: true });
    await group.addGenusRelationshipService({ observationGroupId: "group-1", genusId: "g3" });
    await group.addSpeciesRelationshipService({ observationGroupId: "group-2", speciesId: "s6" });

    expect((await membership.getSpeciesForGroup("group-1")).map((s) => s.speciesId))
      .toEqual(["s1", "s4", "s5"]);
    expect((await membership.getSpeciesForGroup("group-2")).map((s) => s.speciesId))
      .toEqual(["s6"]);
    await expect(membership.getSpeciesForGroup("missing")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("updates and removes rules without duplicates, including after reload", async () => {
    const { observationGroup: group, observationGroupMembership: membership } = app.services;
    const familyRule = { observationGroupId: "group-1", familyId: "f1" };
    const genusRule = { observationGroupId: "group-1", genusId: "g1" };
    const speciesRule = { observationGroupId: "group-1", speciesId: "s1" };

    await group.addFamilyRelationshipService(familyRule);
    await group.addGenusRelationshipService(genusRule);
    await group.addSpeciesRelationshipService(speciesRule);
    await group.addFamilyRelationshipService({ ...familyRule, excluded: true });
    await group.addGenusRelationshipService({ ...genusRule, excluded: true });
    await group.addSpeciesRelationshipService({ ...speciesRule, excluded: true });
    for (const [kind, rule] of [
      ["Family", familyRule], ["Genus", genusRule], ["Species", speciesRule],
    ] as const) {
      expect(JSON.parse(await readFile(
        path.join(tempDir, `observationGroup${kind}.data.json`), "utf-8",
      ))).toEqual([{ ...rule, excluded: true }]);
    }
    expect(await membership.getSpeciesForGroup("group-1")).toEqual([]);

    await group.addSpeciesRelationshipService(speciesRule);
    expect((await membership.getSpeciesForGroup("group-1")).map((s) => s.speciesId))
      .toEqual(["s1"]);
    await group.removeSpeciesRelationshipService("group-1", "s1");
    await group.removeGenusRelationshipService("group-1", "g1");
    await group.addFamilyRelationshipService(familyRule);

    const reloaded = await buildApp({ dataFilePath: tempDir });
    try {
      expect((await reloaded.services.observationGroupMembership.getSpeciesForGroup("group-1"))
        .map((s) => s.speciesId)).toEqual(["s1", "s2", "s3", "s4"]);
    } finally {
      await reloaded.close();
    }
  });

  it("accepts boolean exclusions and rejects non-boolean values in all schemas", async () => {
    for (const [kind, id] of [
      ["family", { familyId: "f1" }],
      ["genus", { genusId: "g1" }],
      ["species", { speciesId: "s1" }],
    ] as const) {
      const payload = { observationGroupId: "group-1", ...id };
      expect((await app.inject({
        method: "POST", url: `/test-${kind}`, payload: { ...payload, excluded: true },
      })).statusCode).toBe(200);
      expect((await app.inject({
        method: "POST", url: `/test-${kind}`, payload: { ...payload, excluded: {} },
      })).statusCode).toBe(400);
    }
  });

  it("validates relationship requests without requiring a group ID", async () => {
    for (const [kind, id] of [
      ["family", { familyId: "f1" }],
      ["genus", { genusId: "g1" }],
      ["species", { speciesId: "s1" }],
    ] as const) {
      const url = `/test-${kind}-request`;
      expect((await app.inject({ method: "POST", url, payload: id })).statusCode).toBe(200);
      expect((await app.inject({ method: "POST", url, payload: {} })).statusCode).toBe(400);
    }
  });

  it("replaces species rules with inclusive rules when synchronizing", async () => {
    const repository = app.repositories.observationGroupSpecies;
    await repository.addRelationship("group-1", "s1", true);
    await repository.addRelationship("group-2", "s2", true);
    await repository.synchronizeRelationships("group-1", ["s1", "s1", "s3"]);

    expect(await repository.getRelationships()).toEqual([
      { observationGroupId: "group-2", speciesId: "s2", excluded: true },
      { observationGroupId: "group-1", speciesId: "s1" },
      { observationGroupId: "group-1", speciesId: "s3" },
    ]);
  });

  it("synchronizes unique inclusive family rules and preserves other groups", async () => {
    const repository = app.repositories.observationGroupFamily;
    await repository.addRelationship("group-1", "f1", true);
    await repository.addRelationship("group-1", "old-family");
    await repository.addRelationship("group-2", "f2", true);

    await repository.synchronizeRelationships("group-1", ["f1", "f1", "f2"]);

    const expected = [
      { observationGroupId: "group-2", familyId: "f2", excluded: true },
      { observationGroupId: "group-1", familyId: "f1" },
      { observationGroupId: "group-1", familyId: "f2" },
    ];
    expect(await repository.getRelationships()).toEqual(expected);
    const reloaded = observationGroupFamilyRepositoryFactory({ dataDir: tempDir });
    expect(await reloaded.getRelationships()).toEqual(expected);

    await repository.synchronizeRelationships("group-1", []);
    expect(await repository.getRelationships()).toEqual([expected[0]]);
    expect(JSON.parse(await readFile(
      path.join(tempDir, "observationGroupFamily.data.json"), "utf-8",
    ))).toEqual([expected[0]]);
  });

  it("reports family synchronization failures", async () => {
    const repository = observationGroupFamilyRepositoryFactory({
      dataDir: path.join(tempDir, "missing"),
    });

    await expect(repository.synchronizeRelationships("group-1", ["f1"]))
      .rejects.toThrow("Failed to replace families for observation group group-1");
  });

  it("synchronizes all rule types with exclusions and last duplicate winning", async () => {
    const service = app.services.observationGroup;
    await service.synchronizeFamilyRelationshipsService("group-1", [
      { familyId: "f1", excluded: true }, "f1", { familyId: "f2", excluded: true },
    ]);
    await service.synchronizeGenusRelationshipsService("group-1", [
      "g1", { genusId: "g1", excluded: true }, "g3",
    ]);
    await service.synchronizeSpeciesRelationshipsService("group-1", [
      { speciesId: "s1", excluded: true }, { speciesId: "s1", excluded: false }, "s3",
    ]);
    const reloaded = await buildApp({ dataFilePath: tempDir });
    try {
      expect(await reloaded.services.observationGroup.getObservationGroupSummaryByIdService("group-1"))
        .toMatchObject({
          families: [
            { observationGroupId: "group-1", familyId: "f1" },
            { observationGroupId: "group-1", familyId: "f2", excluded: true },
          ],
          genera: [
            { observationGroupId: "group-1", genusId: "g1", excluded: true },
            { observationGroupId: "group-1", genusId: "g3" },
          ],
          species: [
            { observationGroupId: "group-1", speciesId: "s1", excluded: false },
            { observationGroupId: "group-1", speciesId: "s3" },
          ],
        });
      expect((await reloaded.services.observationGroupMembership.getSpeciesForGroup("group-1"))
        .map((item) => item.speciesId)).toEqual(["s1", "s3", "s4", "s5"]);
    } finally {
      await reloaded.close();
    }
  });

  it("validates all synchronization inputs before changing relationships", async () => {
    const service = app.services.observationGroup;
    const cases = [
      { repository: app.repositories.observationGroupFamily,
        run: () => service.synchronizeFamilyRelationshipsService("group-1", ["f1", "missing"]) },
      { repository: app.repositories.observationGroupGenus,
        run: () => service.synchronizeGenusRelationshipsService("group-1", ["g1", "missing"]) },
      { repository: app.repositories.observationGroupSpecies,
        run: () => service.synchronizeSpeciesRelationshipsService("group-1", ["s1", "missing"]) },
    ];
    for (const { repository, run } of cases) {
      await expect(run()).rejects.toBeInstanceOf(ValidationError);
      expect(await repository.getRelationships()).toEqual([]);
    }
    await expect(service.synchronizeFamilyRelationshipsService("missing", []))
      .rejects.toBeInstanceOf(ValidationError);
    await expect(service.addSpeciesRelationshipService({ observationGroupId: "group-1", speciesId: "missing" }))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it("deletes a group's rules without touching other groups", async () => {
    const service = app.services.observationGroup;
    for (const group of ["group-1", "group-2"]) {
      await service.addFamilyRelationshipService({ observationGroupId: group, familyId: "f1" });
      await service.addGenusRelationshipService({ observationGroupId: group, genusId: "g1", excluded: true });
      await service.addSpeciesRelationshipService({ observationGroupId: group, speciesId: "s1" });
    }
    await service.removeObservationGroupService("group-1");
    const reloaded = await buildApp({ dataFilePath: tempDir });
    try {
      await expect(reloaded.services.observationGroup.getObservationGroupByIdService("group-1"))
        .rejects.toBeInstanceOf(NotFoundError);
      for (const repository of [
        reloaded.repositories.observationGroupFamily,
        reloaded.repositories.observationGroupGenus,
        reloaded.repositories.observationGroupSpecies,
      ]) {
        expect((await repository.getRelationships()).map((rule) => rule.observationGroupId))
          .toEqual(["group-2"]);
      }
    } finally {
      await reloaded.close();
    }
  });

  it("keeps the group when relationship cleanup fails so deletion can be retried", async () => {
    const service = app.services.observationGroup;
    const failure = vi.spyOn(app.repositories.observationGroupGenus, "synchronizeRelationships")
      .mockRejectedValueOnce(new Error("write failed"));
    await expect(service.removeObservationGroupService("group-1")).rejects.toThrow("write failed");
    expect(await service.getObservationGroupByIdService("group-1")).toMatchObject({ name: "One" });
    failure.mockRestore();
    await service.removeObservationGroupService("group-1");
    await expect(service.getObservationGroupByIdService("group-1")).rejects.toBeInstanceOf(NotFoundError);
  });
});
