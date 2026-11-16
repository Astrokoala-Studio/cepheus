# Generic presentation examples

Two ViewModel files use the same illustrative `.cep` workflow. They use CEP syntax to select an
existing presentation and bind runtime data; query projections are inferred:

```sh
cepheus serve --root examples/presentation-patterns --viewmodel flow.cepv
cepheus serve --root examples/presentation-patterns --viewmodel timeline.cepv
```

- `flow.cepv`: compact Svelte Flow with automatic layout and an explicit review loop.
  Relations carry individual labels and explanations, including Ready to publish
  and Needs revision. Hover or select a line to inspect the transition.
  Drag nodes to save positions in this file. Select a moved node to inspect its
  coordinates or reset it; Auto-arrange clears all saved positions.
- `timeline.cepv`: compact Flowbite Svelte Timeline with ordered,
  text-only cards and detail expanded on selection.

Field names are English and configurable. The example labels are step numbers,
not calendar dates. Records come from runtime queries. Both fill their embedding
container without site framing. The old HTML addresses redirect to these files.
Set `options.compact:false` to show the full exploration controls.

The older JSON files remain as compatibility examples.
