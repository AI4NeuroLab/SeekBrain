Read the analysis query below, inspect the dataset, and complete the analysis.

query:
I want to identify structural connectivity (SC) network modules through a hierarchical consensus algorithm. First, generate a co-assignment probability matrix of SC based on the iterative Louvain algorithm for maximization of modularity. Then, generate the list of module labels by using hierarchical clustering (Ward’s linkage) on the co-assignment matrix of SC. Highlight a partition with 4 modules with thick-edge boxes on the co-assignment probability matrix of SC. Plot the dendrogram along the left side of the matrix. Use SC_matrix_directed_terminals_expanded.npy for analysis and visualization. Before analysis, exclude the following regions, whose IDs are 10 (retina), 34 (pituitary), 44 (caudal hypothalamus), 49 (glossopharyngeal ganglion), and 69 (lateral reticular nucleus).

dataset: ./source_data/

metadata: ./source_data/dataset_meta.json
