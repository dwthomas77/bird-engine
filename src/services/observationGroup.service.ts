import { randomUUID } from "node:crypto";
import { InternalServerError, NotFoundError, ValidationError } from "../errors.js";
import type { ObservationGroupRepository } from "../repositories/observationGroup.repository.js";
import type {
  ObservationGroup,
  ObservationGroupRequest,
  ObservationGroupSummary,
  ObservationGroupFamily,
  ObservationGroupGenus,
  ObservationGroupSpecies,
  ObservationGroupFamilyRequest,
  ObservationGroupGenusRequest,
  ObservationGroupSpeciesRequest,
  ObservationGroupFamilyResponse,
  ObservationGroupGenusResponse,
  ObservationGroupSpeciesResponse,
} from "../types.js";
import type { ObservationGroupFamilyRepository } from "../repositories/observationGroupFamily.repository.js";
import type { ObservationGroupGenusRepository } from "../repositories/observationGroupGenus.repository.js";
import type { ObservationGroupSpeciesRepository } from "../repositories/observationGroupSpecies.repository.js";
import type { TaxonRepository } from "../repositories/taxon.repository.js";
import type { SpeciesRepository } from "../repositories/species.repository.js";

export interface ObservationGroupService {
  getObservationGroupsService(): Promise<ObservationGroup[]>;
  addObservationGroupService(
    newGroup: ObservationGroupRequest,
  ): Promise<ObservationGroup>;
  getObservationGroupByIdService(
    observationGroupId: string,
  ): Promise<ObservationGroup>;
  updateObservationGroupService(
    observationGroupId: string,
    updatedGroup: ObservationGroupRequest,
  ): Promise<ObservationGroup>;
  removeObservationGroupService(observationGroupId: string): Promise<void>;
  getObservationGroupSummaryByIdService(
    observationGroupId: string,
  ): Promise<ObservationGroupSummary>;
  getAllObservationGroupSummariesService(): Promise<ObservationGroupSummary[]>;
  getFamilyRelationshipsService(): Promise<ObservationGroupFamily[]>;
  getGenusRelationshipsService(): Promise<ObservationGroupGenus[]>;
  getSpeciesRelationshipsService(): Promise<ObservationGroupSpecies[]>;
  addFamilyRelationshipService(relationship: ObservationGroupFamily): Promise<ObservationGroupFamily>;
  addGenusRelationshipService(relationship: ObservationGroupGenus): Promise<ObservationGroupGenus>;
  addSpeciesRelationshipService(relationship: ObservationGroupSpecies): Promise<ObservationGroupSpecies>;
  removeFamilyRelationshipService(observationGroupId: string, familyId: string): Promise<void>;
  removeGenusRelationshipService(observationGroupId: string, genusId: string): Promise<void>;
  removeSpeciesRelationshipService(observationGroupId: string, speciesId: string): Promise<void>;
  synchronizeFamilyRelationshipsService(observationGroupId: string, rules: (string | ObservationGroupFamilyRequest)[]): Promise<void>;
  synchronizeGenusRelationshipsService(observationGroupId: string, rules: (string | ObservationGroupGenusRequest)[]): Promise<void>;
  synchronizeSpeciesRelationshipsService(observationGroupId: string, rules: (string | ObservationGroupSpeciesRequest)[]): Promise<void>;
}

export function observationGroupServiceFactory({
  observationGroupRepository,
  observationGroupFamilyRepository,
  observationGroupGenusRepository,
  observationGroupSpeciesRepository,
  taxonRepository,
  speciesRepository,
}: {
  observationGroupRepository: ObservationGroupRepository;
  observationGroupFamilyRepository: ObservationGroupFamilyRepository;
  observationGroupGenusRepository: ObservationGroupGenusRepository;
  observationGroupSpeciesRepository: ObservationGroupSpeciesRepository;
  taxonRepository: TaxonRepository;
  speciesRepository: SpeciesRepository;
}): ObservationGroupService {
  async function getObservationGroupsService() {
    return observationGroupRepository.getObservationGroups();
  }

  async function addObservationGroupService(newGroup: ObservationGroupRequest) {
    const { families, genera, species, ...groupFields } = newGroup;
    await validateGroupRules(newGroup);
    const group = { ...groupFields, observationGroupId: randomUUID() };
    const cleanup: (() => Promise<void>)[] = [];

    try {
      await observationGroupRepository.addObservationGroupToRepository(group);
      if (families?.length) {
        cleanup.push(() => observationGroupFamilyRepository.synchronizeRelationships(group.observationGroupId, []));
        await observationGroupFamilyRepository.synchronizeRelationships(group.observationGroupId, families);
      }
      if (genera?.length) {
        cleanup.push(() => observationGroupGenusRepository.synchronizeRelationships(group.observationGroupId, []));
        await observationGroupGenusRepository.synchronizeRelationships(group.observationGroupId, genera);
      }
      if (species?.length) {
        cleanup.push(() => observationGroupSpeciesRepository.synchronizeRelationships(group.observationGroupId, []));
        await observationGroupSpeciesRepository.synchronizeRelationships(group.observationGroupId, species);
      }
      return group;
    } catch (error) {
      const cleanupErrors: string[] = [];
      for (const remove of cleanup.reverse()) {
        try {
          await remove();
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError instanceof Error ? cleanupError.message : String(cleanupError));
        }
      }
      if (cleanupErrors.length === 0) {
        try {
          await observationGroupRepository.deleteObservationGroupFromRepository(group.observationGroupId);
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError instanceof Error ? cleanupError.message : String(cleanupError));
        }
      }
      if (cleanupErrors.length > 0) {
        const cause = error instanceof Error ? error.message : String(error);
        throw new InternalServerError(
          `Failed to create observation group ${group.observationGroupId}: ${cause}. Rollback failed: ${cleanupErrors.join("; ")}`,
        );
      }
      throw error;
    }
  }

  async function getObservationGroupByIdService(observationGroupId: string) {
    const group =
      await observationGroupRepository.getObservationGroupById(
        observationGroupId,
      );
    if (!group) {
      throw new NotFoundError("Observation group not found", {
        observationGroupId: "Observation group ID does not exist",
      });
    }
    return group;
  }

  async function updateObservationGroupService(
    observationGroupId: string,
    updatedGroup: ObservationGroupRequest,
  ) {
    await getObservationGroupByIdService(observationGroupId);
    const { families, genera, species, ...groupFields } = updatedGroup;
    await validateGroupRules(updatedGroup);
    const group = await observationGroupRepository.updateObservationGroupInRepository({
      ...groupFields,
      observationGroupId,
    });
    if (families !== undefined) {
      await observationGroupFamilyRepository.synchronizeRelationships(observationGroupId, families);
    }
    if (genera !== undefined) {
      await observationGroupGenusRepository.synchronizeRelationships(observationGroupId, genera);
    }
    if (species !== undefined) {
      await observationGroupSpeciesRepository.synchronizeRelationships(observationGroupId, species);
    }
    return group;
  }

  async function removeObservationGroupService(observationGroupId: string) {
    await getObservationGroupByIdService(observationGroupId);
    await observationGroupFamilyRepository.synchronizeRelationships(observationGroupId, []);
    await observationGroupGenusRepository.synchronizeRelationships(observationGroupId, []);
    await observationGroupSpeciesRepository.synchronizeRelationships(observationGroupId, []);
    await observationGroupRepository.deleteObservationGroupFromRepository(
      observationGroupId,
    );
  }

  async function validateRelationshipGroup(observationGroupId: string) {
    if (!await observationGroupRepository.getObservationGroupById(observationGroupId)) {
      throw new ValidationError(
        `Observation group not found for ID: ${observationGroupId}`,
        { observationGroupId: `Observation group not found for ID: ${observationGroupId}` },
      );
    }
  }

  async function validateFamily(familyId: string) {
    if (!(await taxonRepository.getFamilies()).some((family) => family.taxonId === familyId)) {
      throw new ValidationError(`Family not found for ID: ${familyId}`, {
        familyId: `Family not found for ID: ${familyId}`,
      });
    }
  }

  async function validateGenus(genusId: string) {
    if (!await taxonRepository.getGenusById(genusId)) {
      throw new ValidationError(`Genus not found for ID: ${genusId}`, {
        genusId: `Genus not found for ID: ${genusId}`,
      });
    }
  }

  async function validateSpecies(speciesId: string) {
    if (!await speciesRepository.getSpeciesById(speciesId)) {
      throw new ValidationError(`Species not found for ID: ${speciesId}`, {
        speciesId: `Species not found for ID: ${speciesId}`,
      });
    }
  }

  async function validateGroupRules(group: ObservationGroupRequest) {
    for (const rule of group.families ?? []) await validateFamily(rule.familyId);
    for (const rule of group.genera ?? []) await validateGenus(rule.genusId);
    for (const rule of group.species ?? []) await validateSpecies(rule.speciesId);
  }

  async function addFamilyRelationshipService(relationship: ObservationGroupFamily) {
    await validateRelationshipGroup(relationship.observationGroupId);
    await validateFamily(relationship.familyId);
    await observationGroupFamilyRepository.addRelationship(
      relationship.observationGroupId, relationship.familyId, relationship.excluded,
    );
    return relationship;
  }

  async function addGenusRelationshipService(relationship: ObservationGroupGenus) {
    await validateRelationshipGroup(relationship.observationGroupId);
    await validateGenus(relationship.genusId);
    await observationGroupGenusRepository.addRelationship(
      relationship.observationGroupId, relationship.genusId, relationship.excluded,
    );
    return relationship;
  }

  async function addSpeciesRelationshipService(relationship: ObservationGroupSpecies) {
    await validateRelationshipGroup(relationship.observationGroupId);
    await validateSpecies(relationship.speciesId);
    await observationGroupSpeciesRepository.addRelationship(
      relationship.observationGroupId, relationship.speciesId, relationship.excluded,
    );
    return relationship;
  }

  async function synchronizeFamilyRelationshipsService(
    observationGroupId: string, rules: (string | ObservationGroupFamilyRequest)[],
  ) {
    await validateRelationshipGroup(observationGroupId);
    for (const rule of rules) await validateFamily(typeof rule === "string" ? rule : rule.familyId);
    await observationGroupFamilyRepository.synchronizeRelationships(observationGroupId, rules);
  }

  async function synchronizeGenusRelationshipsService(
    observationGroupId: string, rules: (string | ObservationGroupGenusRequest)[],
  ) {
    await validateRelationshipGroup(observationGroupId);
    for (const rule of rules) await validateGenus(typeof rule === "string" ? rule : rule.genusId);
    await observationGroupGenusRepository.synchronizeRelationships(observationGroupId, rules);
  }

  async function synchronizeSpeciesRelationshipsService(
    observationGroupId: string, rules: (string | ObservationGroupSpeciesRequest)[],
  ) {
    await validateRelationshipGroup(observationGroupId);
    for (const rule of rules) await validateSpecies(typeof rule === "string" ? rule : rule.speciesId);
    await observationGroupSpeciesRepository.synchronizeRelationships(observationGroupId, rules);
  }

  async function enrichObservationGroupWithSummary(
    group: ObservationGroup,
    families: ObservationGroupFamily[],
    genera: ObservationGroupGenus[],
    species: ObservationGroupSpecies[],
  ): Promise<ObservationGroupSummary> {
    const filteredFamilies: ObservationGroupFamilyResponse[] = families.filter(
      (rel) => rel.observationGroupId === group.observationGroupId,
    ).map((rel) => ({
      familyId: rel.familyId,
      excluded: rel.excluded,
    }));
    const filteredGenera: ObservationGroupGenusResponse[] = genera.filter(
      (rel) => rel.observationGroupId === group.observationGroupId,
    ).map((rel) => ({
      genusId: rel.genusId,
      excluded: rel.excluded,
    }));
    const filteredSpecies: ObservationGroupSpeciesResponse[] = species.filter(
      (rel) => rel.observationGroupId === group.observationGroupId,
    ).map((rel) => ({
      speciesId: rel.speciesId,
      excluded: rel.excluded,
    }));

    return {
      ...group,
      families: filteredFamilies,
      genera: filteredGenera,
      species: filteredSpecies,
    };
  }

  async function getObservationGroupSummaryByIdService(
    observationGroupId: string,
  ): Promise<ObservationGroupSummary> {
    const group: ObservationGroup =
      await getObservationGroupByIdService(observationGroupId);
    const [families, genera, species] = await Promise.all([
      observationGroupFamilyRepository.getRelationships(),
      observationGroupGenusRepository.getRelationships(),
      observationGroupSpeciesRepository.getRelationships(),
    ]);
    const groupWithSummary = await enrichObservationGroupWithSummary(
      group,
      families,
      genera,
      species,
    );
    return groupWithSummary;
  }

  async function getAllObservationGroupSummariesService() {
    const groups = await getObservationGroupsService();
    const groupsWithSummaries = await Promise.all(
      groups.map(async (group) =>
        enrichObservationGroupWithSummary(
          group,
          await observationGroupFamilyRepository.getRelationships(),
          await observationGroupGenusRepository.getRelationships(),
          await observationGroupSpeciesRepository.getRelationships(),
        ),
      ),
    );
    return groupsWithSummaries;
  }

  return {
    getObservationGroupsService,
    addObservationGroupService,
    getObservationGroupByIdService,
    updateObservationGroupService,
    removeObservationGroupService,
    getObservationGroupSummaryByIdService,
    getAllObservationGroupSummariesService,
    getFamilyRelationshipsService: observationGroupFamilyRepository.getRelationships,
    getGenusRelationshipsService: observationGroupGenusRepository.getRelationships,
    getSpeciesRelationshipsService: observationGroupSpeciesRepository.getRelationships,
    addFamilyRelationshipService,
    addGenusRelationshipService,
    addSpeciesRelationshipService,
    removeFamilyRelationshipService: observationGroupFamilyRepository.removeRelationship,
    removeGenusRelationshipService: observationGroupGenusRepository.removeRelationship,
    removeSpeciesRelationshipService: observationGroupSpeciesRepository.removeRelationship,
    synchronizeFamilyRelationshipsService,
    synchronizeGenusRelationshipsService,
    synchronizeSpeciesRelationshipsService,
  };
}
