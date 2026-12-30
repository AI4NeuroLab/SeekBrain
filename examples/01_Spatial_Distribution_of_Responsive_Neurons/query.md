Read the analysis query below, inspect the dataset, and complete the analysis.

query:
I aim to depict the spatial distribution of individual neurons characterized by their motor and light/dark responses across all fish larvae. Compile neurons from all larvae in 3D atlas coordinates, and then apply a spatial statistical threshold (P < 0.025) to exclude cells found in locations where few other cells from the same category were observed across individuals. Analyze the following files in each fish's folder: correlated_motor.npy, anticorrelated_motor.npy, correlated_dark.npy, and correlated_light.npy. Zebrafish atlas and regional information are in the atlas folder. For some folders that don't contain correlated_motor.npy and anticorrelated_motor.npy, only process correlated_dark.npy and correlated_light.npy.

dataset: ./source_data/

metadata: ./source_data/dataset_meta.json
