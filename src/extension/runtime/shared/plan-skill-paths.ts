import { join } from "node:path";

// Curated planning references for the ten ModelScope example questions.
// Reuse the original SKILL.md files and Pi's description-first skill loader.
export const PLAN_RECIPE_PATHS = [
  "Multimodal-joint-analysis/Dynamics-Behavior Coupling/ns_multi-c_elegans-ca_behavior-ridge-timeseries_trace",
  "Multimodal-joint-analysis/Dynamics-Behavior Coupling/ns_multi-c_elegans-ca_behavior-umap-embedding_scatter_plot",
  "Multimodal-joint-analysis/Dynamics-Behavior Coupling/ns_multi-c_elegans-ca_behavior-pca-pc_feature_heatmap",
  "Multimodal-joint-analysis/Dynamics-Behavior Coupling/ns_multi-macaque-spike_behavior-classified_firing_rate-raster_psth",
  "Multimodal-joint-analysis/Dynamics-Behavior Coupling/ns_multi-mouse-spike_behavior-glm-decoding_metrics",
  "Multimodal-joint-analysis/Structure Function Coupling/ns_multi-mouse-spike_anatomy-significant_neuron_fraction-atlas_contour_map",
  "Single-modality/Structural Modality/ns_ana-zebrafish-sc_matrix-hierarchical_consensus_clustering-consensus_matrix_dendrogram",
  "Multimodal-joint-analysis/Dynamics-Behavior Coupling/ns_multi-zebrafish-ca_behavior-permutation-spatial_density",
  "Multimodal-joint-analysis/Dynamics-Behavior Coupling/ns_multi-zebrafish-ca_behavior-circular_correlation-tuning_curve",
  "Single-modality/Molecular Modality/ns_ana-mouse-omics-differential_gene-temporal_expression_profile",
] as const;

export function planSkillPaths(packageRoot: string, includeRecipes = false): string[] {
  return [join(packageRoot, "skills", "plan"),
    ...(includeRecipes ? PLAN_RECIPE_PATHS.map(path => join(packageRoot, "recipes", path)) : [])];
}
