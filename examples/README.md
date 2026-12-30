# SeekBrain examples

## Quick start

1. [Install and configure SeekBrain](../README.md).
2. [Choose an example](#choose-an-example) and download the data if needed.
3. Open the example folder in SeekBrain and send `Process query.md` in the chat.

## Choose an example

The GitHub repository contains all six examples. The installer includes example 03 with its data.

| ID | Analysis | Organism | Data |
| --- | --- | --- | --- |
| 01 | [Spatial distribution of responsive neurons](01_Spatial_Distribution_of_Responsive_Neurons/) | Larval zebrafish | [Required files](01_Spatial_Distribution_of_Responsive_Neurons/source_data/dataset_meta.json) |
| 02 | [Head direction coding across learning stages](02_Head_Direction_Cell_Analysis/) | Larval zebrafish | Included |
| 03 | [Structural connectivity modules](03_Structural_Connectivity_Analysis/) | Larval zebrafish | Included |
| 04 | [Single-neuron spiking during perceptual decisions](04_Single_Neuron_Spiking_Analysis/) | Macaque | Included |
| 05 | [Feeding responses in a UMAP embedding](05_Feeding_Encoding_in_UMAP_Space/) | *C. elegans* | [Required files](05_Feeding_Encoding_in_UMAP_Space/source_data/dataset_meta.json) |
| 06 | [Neural dynamics and behavioral tuning](06_Neural_Dynamics_and_Behavioral_Tuning/) | *C. elegans* | [Required files](06_Neural_Dynamics_and_Behavioral_Tuning/source_data/dataset_meta.json) |

For **01, 05 and 06**, select **Required files** to check the paths in `dataset_meta.json`. Use the links below to download the inputs and unpack them under `source_data/`.

- **01** — From the [Borealis record](https://doi.org/10.5683/SP3/IIVGOB), download `Subjects/` (`fish1`–`fish22`) and `Atlas/` into `source_data/`, preserving the directory names (note that `fish5`, `fish17`, and `fish20` lack motor recordings and have no motor-response masks. If a raw download contains only `data.hdf5` and swim/tail files without precomputed `correlated_*.npy` masks, generate them first with the regression code in [`pdesrosiers/Legare-zebrafish-brain-networks`](https://github.com/pdesrosiers/Legare-zebrafish-brain-networks)).
- **05** — From [Zenodo record 8150515](https://doi.org/10.5281/zenodo.8150515), download `umap_dict.jld2.bz2` and `analysis_dict.jld2.bz2`, then decompress both `.jld2.bz2` archives to `.jld2` under `source_data/`.
- **06** — From [Zenodo record 8150515](https://doi.org/10.5281/zenodo.8150515), download `fit_results_lite.jld2.bz2` and `analysis_dict.jld2.bz2`, then decompress both `.jld2.bz2` archives to `.jld2` under `source_data/` (**05** and **06** share the same `analysis_dict.jld2`).

## Data sources and citations

Please cite the dataset and its associated study when using these data.

| Examples | Dataset | Study | Figure panels |
| --- | --- | --- | --- |
| 01, 03 | [Borealis](https://doi.org/10.5683/SP3/IIVGOB) | [Légaré et al., *Science Advances* (2025)](https://doi.org/10.1126/sciadv.adv7576) | 5F, 3A |
| 02 | [Zenodo](https://doi.org/10.5281/zenodo.17233579) | [Tanaka & Portugues, *Nature* (2026)](https://doi.org/10.1038/s41586-025-09888-x) | 4G |
| 04 | [Figshare, v1](https://doi.org/10.6084/m9.figshare.29052116.v1) | [Genkin et al., *Nature* (2025)](https://doi.org/10.1038/s41586-025-09199-1) | 3C |
| 05, 06 | [Zenodo](https://doi.org/10.5281/zenodo.8150515) | [Atanas, Kim et al., *Cell* (2023)](https://doi.org/10.1016/j.cell.2023.07.035) | 3B, 3G |

## Data licenses and attribution

SeekBrain's [MIT license](../LICENSE) covers the software. Third-party datasets retain their original licenses. Consult the linked data records for the terms that apply to each dataset.

- **02** includes one recording (`20240530_f4_v10b_9dpf`) from `main03.zip` by Tanaka and Portugues ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). The example omits the experimenter name and local paths from the behavioral metadata, while keeping all measurements unchanged.
- **03** includes the directed connectivity matrix (`Files/SC_matrix_directed_terminals_expanded.npy`) and the upstream `excluded_regions.npy` file from the Légaré et al. dataset ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). Note that `excluded_regions.npy` lists only region index 49, whereas `query.md` specifies all five regions to exclude in this analysis. [Original analysis code](https://github.com/pdesrosiers/Legare-zebrafish-brain-networks).
- **04** includes spike and trial tables for subject 0, session 50, together with the unit table across sessions from the [Genkin et al. Figshare data record, v1](https://doi.org/10.6084/m9.figshare.29052116.v1) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- **01, 05 and 06** use data obtained directly from the official repositories above. No data files from those examples are bundled here.
