import { describe, expect, it } from "vitest";
import { taxonRepositoryFactory } from "../../src/repositories/taxon.repository.js";

const repo = taxonRepositoryFactory({ dataDir: "../../data" });

describe("taxonRepository", () => {
  it("lists all taxa and filters by rank", async () => {
    expect((await repo.getTaxa("family")).map((t) => t.taxonId)).toContain(
      "anatidae",
    );
    expect((await repo.getTaxa("species")).length).toBe(0);
    expect((await repo.getTaxa("genus")).map((t) => t.taxonId)).toContain(
      "cyanocitta",
    );
  });

  it("gets a taxon by id", async () => {
    expect(await repo.getTaxonById("anas")).toMatchObject({
      rank: "genus",
      familyId: "anatidae",
    });
    expect(await repo.getTaxonById("nope")).toBeUndefined();
  });

  it("links families and genera", async () => {
    expect((await repo.getGenera("anatidae")).map((g) => g.taxonId)).toContain(
      "anas",
    );
    expect(await repo.getFamilyByGenusId("anas")).toMatchObject({
      taxonId: "anatidae",
    });
    expect(await repo.getFamilyByGenusId("nope")).toBeUndefined();
    expect(await repo.getGenusById("anas")).toBeDefined();
  });

  it("includes genera from both existing and newly added families", async () => {
    expect(await repo.getFamilyByGenusId("mareca")).toMatchObject({
      taxonId: "anatidae",
    });
    expect(await repo.getFamilyByGenusId("falco")).toMatchObject({
      taxonId: "falconidae",
    });
    expect((await repo.getGenera("tyrannidae")).map((g) => g.taxonId)).toEqual(
      expect.arrayContaining(["empidonax", "tyrannus"]),
    );
  });

  it("has unique taxon IDs and a valid family for every genus", async () => {
    const families = await repo.getFamilies();
    const genera = await repo.getGenera();
    const ids = [...families, ...genera].map((taxon) => taxon.taxonId);
    const familyIds = new Set(families.map((family) => family.taxonId));

    expect(new Set(ids).size).toBe(ids.length);
    for (const genus of genera) {
      expect(familyIds.has(genus.familyId)).toBe(true);
    }
    for (const family of families) {
      expect(genera.some((genus) => genus.familyId === family.taxonId)).toBe(true);
    }
  });
});
