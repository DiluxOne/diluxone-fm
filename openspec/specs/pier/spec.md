# pier Specification

## Purpose
How the scene draws the Mar de Ajó pier: where its concrete is, what is on it and when it is drawn again.

## Requirements

### Requirement: The piles and the bottom beams are clean concrete
The scene SHALL draw every pile and every bottom beam with no stain, rust, damp or moss. The only mark on those in the sea SHALL be the dark band the water leaves right above it, 0.18 m high, with a level top edge, as high on both piles of a row and in one color and opacity for the piles and the beam, where it stops at the beam's top. Nothing of the pile painted over the band SHALL cover it, at any waves.

#### Scenario: What is kept of the piles and the beams
- **WHEN** the fixed parts of the pier are drawn
- **THEN** the foot of each row in the sea has no mark, and neither do the other parts, where the rest of the piles and the beams on the sand are
- **TEST** tests/pier-shape.test.js::C2 (#705): what is kept of the piles and the bottom beams is clean concrete, with no mark on it

#### Scenario: A minute of calm, rough and the roughest sea
- **WHEN** the water rises and falls at the rows in the sea
- **THEN** each pile has one band from the water up to 0.18 m over it, level and as high on both piles, the beam has its own while it is out of the water, and no crest's band is cut
- **TEST** tests/pier-shape.test.js::C2 (#705): the only mark on a row in the sea is the water's band, even, as high on both piles, and no crest cuts it
- **TEST** e2e/pier-shape.spec.ts::C2 (#705): the piles of the first row in the sea are one color over the water's band, and darker inside it

### Requirement: The blocks and the girder are clean concrete
The scene SHALL draw the blocks on the piles and the girder along the deck with no stain, rust streak, drip or moss, in any light and wet or dry: the pier has the real one's shape, and its wear is not copied.

#### Scenario: Every fixed part by day, at sunset, at night and wet
- **WHEN** the fixed parts of the pier are drawn in each of those moments
- **THEN** none of them has a mark that lets the concrete show through
- **TEST** tests/pier-shape.test.js::C1 (#706): no fixed part of the pier has a stain, a rust streak, a drip or moss, by day, at sunset, at night or wet

#### Scenario: The nearest block and the near girder in the browser
- **WHEN** the scene draws the pier by day
- **THEN** the front of the nearest whole block is one flat color, and the face of the near girder keeps its color from top to bottom
- **TEST** e2e/pier-shape.spec.ts::C1 (#706): the front of the nearest whole block is one flat color, and the near girder one from top to bottom

### Requirement: The pier keeps its place and its size
The scene SHALL draw the piles, the blocks, the bottom beams, the railing's posts and the lamps at one fixed geometry in meters, the one the walkers and the dogs steer around.

#### Scenario: The shape compared with a table written by hand
- **WHEN** the shape the pier describes and the corners it paints are compared with the table, in meters
- **THEN** every pile, block, beam, post and lamp is in its place and of its size
- **TEST** tests/pier-shape.test.js::C3 (#705): the piles, the blocks, the beams, the posts and the lamps are where they were, of the same size

### Requirement: The fixed concrete is drawn once while the light stays
The scene SHALL draw the fixed parts of the pier again only when the light, the fog or the wetness change, and SHALL paint the water's band in each frame, never in a fixed part.

#### Scenario: A hundred frames of the same moment
- **WHEN** the pier is drawn in 100 frames in a row with the same light, fog and wetness
- **THEN** each fixed part is drawn once, and nothing is added to it while the water moves
- **TEST** tests/pier-shape.test.js::C4 (#705): with the same light, fog and wetness, 100 frames draw the fixed concrete and its posts once, and drawing it twice gives the same
