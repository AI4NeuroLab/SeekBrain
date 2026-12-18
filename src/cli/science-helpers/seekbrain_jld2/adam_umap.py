"""Readers tested against the Adam benchmark JLD2 fixtures; not a general Julia decoder."""
from __future__ import annotations
from pathlib import Path
import h5py
import numpy as np

def _decode_key(f, key_ds):
    """Turn a JLD2 dict-key dataset into a Python-friendly value."""
    if key_ds.dtype.kind == 'S':
        v = key_ds[()]
        if key_ds.shape == ():
            return v.decode() if isinstance(v, (bytes, np.bytes_)) else v
        return v
    return key_ds[()]

def dict_from_pair_array(f, arr):
    """Materialise a Julia ``Dict`` stored as an array of (first, second) refs."""
    d = {}
    for r in arr:
        pair = f[r][()]
        k = _decode_key(f, f[pair['first']])
        d[k] = f[pair['second']]
    return d

def as_pair_array(f, ds):
    """Return the underlying pair-ref array if ``ds`` is a Julia Dict, else None."""
    if isinstance(ds, h5py.Dataset) and ds.dtype == np.dtype('O') and (ds.shape == ()):
        inner = f[ds[()]]
        if isinstance(inner, h5py.Dataset) and inner.dtype.kind == 'O':
            arr = inner[()]
            try:
                first = f[arr[0]]
                if first.dtype.names and 'first' in first.dtype.names:
                    return arr
            except Exception:
                return None
    return None

def jld_dict(f, ds):
    """Convenience: return dict view of a JLD2 Dict-scalar dataset."""
    arr = as_pair_array(f, ds)
    if arr is None:
        raise ValueError(f'Object {ds} is not a JLD2 Dict')
    return dict_from_pair_array(f, arr)

def top_dict(f, name):
    """Materialise a top-level JLD2 dict (e.g. 'analysis_dict', 'umap_dict')."""
    return dict_from_pair_array(f, f[f[name][()]][()])

def load_umap_embedding(umap_path):
    """
    Pool every per-neuron UMAP coordinate from ``hierarchical_umap_all``.

    Returns
    -------
    coords : (N, 2) ndarray of float64
    keys   : list of (animal, range, neuron_index, class) tuples aligned to coords
    """
    with h5py.File(str(umap_path), 'r') as f:
        top = top_dict(f, 'umap_dict')
        hu_arr = f[top['hierarchical_umap_all'][()]][()]
        coords = []
        keys = []
        for cr in hu_arr:
            pair = f[cr][()]
            cls = f[pair['first']][()].decode()
            sub = f[f[pair['second']][()]][()]
            for r in sub:
                p = f[r][()]
                k_ds = f[p['first']]
                v_ds = f[p['second']]
                names = k_ds.dtype.names
                if not names or '1' not in names:
                    continue
                k = k_ds[()]
                animal = k['1'].decode() if isinstance(k['1'], (bytes, np.bytes_)) else k['1']
                rng = int(k['2'])
                idx = int(k['3'])
                coords.append(np.asarray(v_ds[()], dtype=float))
                keys.append((animal, rng, idx, cls))
    return (np.asarray(coords, dtype=float), keys)

def load_feeding_categories(analysis_path):
    """
    Return a mapping ``(animal, range, neuron_idx) -> label`` where label is
    one of ``'act'``, ``'rect_act'``, ``'inh'``, ``'rect_inh'``.

    Neurons absent from this mapping are treated as feeding-non-significant.
    """
    labels = {}
    with h5py.File(str(analysis_path), 'r') as f:
        top = top_dict(f, 'analysis_dict')
        nc = jld_dict(f, top['neuron_categorization'])
        for animal, ds in nc.items():
            ranges = jld_dict(f, ds)
            for rng_key, rd in ranges.items():
                cat_dict = jld_dict(f, rd)
                p_ds = cat_dict.get('P')
                if p_ds is None:
                    continue
                p_cats = jld_dict(f, p_ds)
                rng = int(rng_key)
                for cat_name in ('act', 'rect_act', 'inh', 'rect_inh'):
                    arr_ds = p_cats.get(cat_name)
                    if arr_ds is None:
                        continue
                    idxs = np.asarray(arr_ds[()]).ravel()
                    for i in idxs:
                        labels[animal, rng, int(i)] = cat_name
    return labels
