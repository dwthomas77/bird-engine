import { describe, expect, it, vi } from "vitest";
import { ValidationError } from "../../src/errors.js";
import { observationGroupServiceFactory } from "../../src/services/observationGroup.service.js";
import { observationGroupFamilyRepositoryFactory } from "../../src/repositories/observationGroupFamily.repository.js";
import { observationGroupSpeciesRepositoryFactory } from "../../src/repositories/observationGroupSpecies.repository.js";
import { speciesRepositoryFactory } from "../../src/repositories/species.repository.js";
import type { ObservationGroupRepository } from "../../src/repositories/observationGroup.repository.js";
import type { ObservationGroupGenusRepository } from "../../src/repositories/observationGroupGenus.repository.js";
import type { TaxonRepository } from "../../src/repositories/taxon.repository.js";

function createObservationGroupRepository(): ObservationGroupRepository {
  return {
    getObservationGroups: vi.fn(),
    addObservationGroupToRepository: vi.fn(),
    getObservationGroupById: vi.fn(),
    updateObservationGroupInRepository: vi.fn(),
    deleteObservationGroupFromRepository: vi.fn(),
  };
}

function createObservationGroupGenusRepository(): ObservationGroupGenusRepository {
  return {
    getRelationships: vi.fn(),
    addRelationship: vi.fn(),
    removeRelationship: vi.fn(),
    synchronizeRelationships: vi.fn(),
  };
}

function createTaxonRepository(): TaxonRepository {
  return {
    getTaxa: vi.fn(),
    getTaxonById: vi.fn(),
    getFamilies: vi.fn(),
    getFamilyByGenusId: vi.fn(),
    getGenera: vi.fn(),
    getGenusById: vi.fn(),
    getSpecies: vi.fn(),
    getSpeciesById: vi.fn(),
  };
}

describe("ObservationGroupGenusService", () => {
  it("adds a relationship after validating the group and genus", async () => {
    const observationGroupRepository = createObservationGroupRepository();
    const observationGroupGenusRepository =
      createObservationGroupGenusRepository();
    const taxonRepository = createTaxonRepository();
    vi.mocked(observationGroupRepository.getObservationGroupById)
      .mockResolvedValue({
        observationGroupId: "group-1",
        name: "Raptors",
      });
    vi.mocked(taxonRepository.getGenusById).mockResolvedValue({
      taxonId: "genus-1",
      rank: "genus",
      name: "Buteo",
      familyId: "family-1",
    });

    const service = observationGroupServiceFactory({
      observationGroupGenusRepository,
      observationGroupRepository,
      taxonRepository,
      observationGroupFamilyRepository: observationGroupFamilyRepositoryFactory({ dataDir: "." }),
      observationGroupSpeciesRepository: observationGroupSpeciesRepositoryFactory({ dataDir: "." }),
      speciesRepository: speciesRepositoryFactory({ dataDir: "." }),
    });
    const relationship = {
      observationGroupId: "group-1",
      genusId: "genus-1",
    };

    await expect(service.addGenusRelationshipService(relationship)).resolves.toEqual(
      relationship,
    );
    expect(observationGroupGenusRepository.addRelationship).toHaveBeenCalledWith(
      "group-1",
      "genus-1",
      undefined,
    );
  });

  it("rejects a relationship to an unknown genus", async () => {
    const observationGroupRepository = createObservationGroupRepository();
    const observationGroupGenusRepository =
      createObservationGroupGenusRepository();
    const taxonRepository = createTaxonRepository();
    vi.mocked(observationGroupRepository.getObservationGroupById)
      .mockResolvedValue({
        observationGroupId: "group-1",
        name: "Raptors",
      });
    vi.mocked(taxonRepository.getGenusById).mockResolvedValue(undefined);

    const service = observationGroupServiceFactory({
      observationGroupGenusRepository,
      observationGroupRepository,
      taxonRepository,
      observationGroupFamilyRepository: observationGroupFamilyRepositoryFactory({ dataDir: "." }),
      observationGroupSpeciesRepository: observationGroupSpeciesRepositoryFactory({ dataDir: "." }),
      speciesRepository: speciesRepositoryFactory({ dataDir: "." }),
    });

    await expect(
      service.addGenusRelationshipService({
        observationGroupId: "group-1",
        genusId: "missing-genus",
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(observationGroupGenusRepository.addRelationship).not.toHaveBeenCalled();
  });
});
