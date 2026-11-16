# Map styles

One reusable map ViewModel, with no task-specific HTML or JavaScript:

```sh
cepheus serve --root examples/map-styles --viewmodel map.cepv
```

Use the corner selector for standard, light, color, dark, 3D and offline diagram
views. Online maps use OpenFreeMap with visible attribution and no API key.
3D focuses the current point and supports drag/wheel/keyboard navigation. Modern
building coverage and supplied heights vary by location; this does not model
historical buildings or elevated terrain. Network/WebGL failures retain the diagram.

The single landmark coordinate is from Wikidata Q9188, revision 2559360832
(structured data CC0). The 3D building geometry comes from the online map source;
it is not copied into the Cepheus fact model. `cards.cepv` registers the same map
for landmark references. `"3d"` needs quotes in CEP syntax.
