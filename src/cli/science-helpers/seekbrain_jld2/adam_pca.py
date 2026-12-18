"""Readers tested against the Adam benchmark JLD2 fixtures; not a general Julia decoder."""
from __future__ import annotations
from pathlib import Path
import h5py
import numpy as np

def _read_scalar_key(obj):
    v = obj[()]
    if isinstance(v, (bytes, str)):
        return v.decode() if isinstance(v, bytes) else v
    if isinstance(v, (int, float, np.integer, np.floating)):
        return v.item() if hasattr(v, 'item') else v
    if isinstance(v, np.ndarray):
        try:
            return ''.join((chr(c) for c in v.flatten()))
        except Exception:
            pass
        if v.size == 1:
            return v.flatten()[0].item()
    return v

def _dict_from_obj(f: h5py.File, obj):
    """Julia Dict stored as an Array of Pair{K,V} references."""
    if isinstance(obj, h5py.h5r.Reference):
        obj = f[obj]
    v = obj[()]
    if isinstance(v, h5py.h5r.Reference):
        obj = f[v]
        v = obj[()]
    if not isinstance(v, np.ndarray):
        return None
    out = {}
    for ref in v.flatten():
        item = f[ref]
        kv = item[()]
        try:
            first = kv['first']
            second = kv['second']
        except Exception:
            continue
        k = _read_scalar_key(f[first])
        out[k] = second
    return out

def _read_array(f: h5py.File, ref):
    obj = f[ref]
    v = obj[()]
    if isinstance(v, h5py.h5r.Reference):
        obj = f[v]
        v = obj[()]
    return v

def load_traces_and_ranges(path: str, animal: str):
    """Return (trace_array (T,N), ranges list of (start,stop))."""
    with h5py.File(path, 'r') as f:
        top = f[f['fit_results_lite'][()]]
        root = _dict_from_obj(f, top)
        animal_d = _dict_from_obj(f, root[animal])
        trace = _read_array(f, animal_d['trace_array'])
        ranges = _read_array(f, animal_d['ranges'])
        rng_list = [(int(r['start']), int(r['stop'])) for r in ranges]
    return (np.asarray(trace, dtype=float), rng_list)

def load_cepnem_tuning(path: str, animal: str, rng_idx: int):
    """Return dict neuron_id -> {v_fwd, θh_dorsal, P_pos, ...}."""
    with h5py.File(path, 'r') as f:
        root_ds = f[f['analysis_dict'][()]]
        root = {}
        for ref in root_ds[:]:
            item = f[ref]
            kv = item[()]
            key_obj = f[kv['first']]
            key = _read_scalar_key(key_obj)
            root[key] = kv['second']
        tsm = _dict_from_obj(f, root['tuning_strength_mean'])
        animal_d = _dict_from_obj(f, tsm[animal])
        rng_d = _dict_from_obj(f, animal_d[rng_idx])
        result = {}
        for neuron_id, ref in rng_d.items():
            var_d = _dict_from_obj(f, ref)
            vals = {}
            for vname, vref in var_d.items():
                v = _read_array(f, vref)
                if isinstance(v, np.ndarray) and v.shape == ():
                    v = v.item()
                elif isinstance(v, np.ndarray) and v.size == 1:
                    v = float(v.flatten()[0])
                vals[vname] = v
            result[int(neuron_id)] = vals
    return result
