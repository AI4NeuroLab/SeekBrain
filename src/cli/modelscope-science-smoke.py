"""Small native checks; no analysis data or network is used."""
import argparse
import importlib
from pathlib import Path
import shutil
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument('--imports-only', action='store_true')
parser.add_argument('--check-atlas', action='store_true')
parser.add_argument('--atlas-source', type=Path)
args = parser.parse_args()

if args.atlas_source or args.check_atlas:
    from iblatlas.atlas import AllenAtlas
    from iblatlas.flatmaps import swanson, swanson_json
    # Prevent an unnoticed download during the cache verification.
    from one.remote import aws
    def offline(*a, **kw):
        raise RuntimeError('Atlas cache verification attempted a network download')
    aws.s3_download_file = offline
    target = AllenAtlas._get_cache_dir() / 'flatmaps'
    target.mkdir(parents=True, exist_ok=True)
    for name in ['swansonpaths.json', 'swanson2allen.npz']:
        destination = target / name
        # Keep existing user cache files; only seed missing assets.
        if not destination.exists():
            if args.check_atlas:
                raise SystemExit(3)
            shutil.copyfile(args.atlas_source / name, destination)
    assert swanson().size > 0
    assert len(swanson_json()) > 0
    print('SeekBrain: IBL Swanson cache ready: ' + str(target), flush=True)
else:
    for name in 'numpy scipy pandas matplotlib sklearn statsmodels h5py hdf5plugin tables pyarrow iblatlas one.api networkx igraph joblib tifffile anndata scanpy tqdm seekbrain_jld2'.split():
        importlib.import_module(name)
    if not args.imports_only:
        import numpy as np
        import pandas as pd
        import h5py
        import hdf5plugin
        import scanpy as sc
        import anndata as ad
        import igraph as ig
        import networkx as nx
        import tifffile
        import matplotlib
        matplotlib.use('Agg')
        import matplotlib.pyplot as plt
        from sklearn.decomposition import PCA
        from scipy.cluster.hierarchy import linkage
        from statsmodels.api import OLS, add_constant
        from iblatlas.regions import BrainRegions
        x = np.random.default_rng(1).normal(size=(20, 8))
        PCA(n_components=2).fit_transform(x)
        linkage(x, method='ward')
        OLS(x[:, 0], add_constant(x[:, 1:3])).fit()
        a = ad.AnnData(x)
        sc.pp.pca(a, n_comps=2)
        ig.Graph.Ring(10).community_multilevel()
        nx.community.louvain_communities(nx.cycle_graph(10), seed=1)
        assert BrainRegions().id.size > 0
        with tempfile.TemporaryDirectory(prefix='seekbrain-science-check-') as temporary:
            folder = Path(temporary)
            df = pd.DataFrame(x)
            df.to_parquet(folder / 'check.parquet')
            assert pd.read_parquet(folder / 'check.parquet').shape == (20, 8)
            df.to_hdf(folder / 'check.h5', key='data')
            assert pd.read_hdf(folder / 'check.h5', key='data').shape == (20, 8)
            with h5py.File(folder / 'compressed.h5', 'w') as file:
                file.create_dataset('data', data=x, **hdf5plugin.Blosc())
            with h5py.File(folder / 'compressed.h5') as file:
                np.testing.assert_allclose(file['data'][:], x)
            tifffile.imwrite(folder / 'check.tif', x.astype('float32'))
            assert tifffile.imread(folder / 'check.tif').shape == (20, 8)
            a.write_h5ad(folder / 'check.h5ad')
            backed = ad.read_h5ad(folder / 'check.h5ad', backed='r')
            try:
                assert backed[:2, :3].X.shape == (2, 3)
            finally:
                backed.file.close()
            plt.plot([1, 2, 3])
            plt.savefig(folder / 'check.png')
            plt.close()
    print('SeekBrain: Scientific dependency checks passed.', flush=True)
