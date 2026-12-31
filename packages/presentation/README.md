# @cityscape/presentation

The city in 3D (PHASE_6_PLAN.md, ADR-042), drawn with Three.js. It has the look of Version 1:
the city by day, at night and in the rain, with everybody and everything that moves in it. A camera, a click on whatever there is, following somebody, and four levels of quality.

It gets the answers to `city.map` and `city.moves`, and imports no code of the simulation (RA-3; dependency-cruiser `layer-presentation`). `CityPlan` says which parts
of the answer it needs, and TypeScript checks in `apps/web` that they fit.

```ts
const view = new CityView(canvas, map, layoutCity(map, 'old-town'), (picked) => { /* a building, a person, a car, a bus, a train, an empty lot, or nothing was clicked */ });
view.hear(moves); // about ten times a second: the answer to `city.moves` with { since: view.heard }
view.city({ windows, cars, children }); // for each building, which part of its windows shines, and how many cars stand there
view.time(17.5); // the time of day, for the light
view.mark({ kind: 'person', id: 12 }); // marks somebody or something, or a building
view.follow(); // and goes along with them
view.home(); // shows the whole city
view.quality('ultra'); // low, medium, high or ultra
```

| File | Contents |
| --- | --- |
| `src/layout.ts` | Where everything stands: pavements around the blocks, and a house for each building. Pure, so the same city always gives the same layout |
| `src/decoration.ts` | What the view adds: lamps, road markings, trees, and something on every empty lot. Pure. Nobody in the simulation knows about it |
| `src/types.ts` | What a layout is made of |
| `src/geometry.ts` | Plane geometry, and the best rectangle in a lot |
| `src/style.ts` | The numbers that make the three characters look different |
| `src/camera.ts` | Where the camera is, how it moves, and where it may not go. Pure |
| `src/light.ts` | The light of a time of day, and which part of the city gets shadows. Pure |
| `src/motion.ts` | Where everybody and everything is in the picture, from the states of `city.moves`. Pure |
| `src/apart.ts` | How people keep out of each other's way and out of vehicles. Pure |
| `src/roads.ts` | A point on a street, from how far along it and how far beside its middle it is. Pure |
| `src/carpark.ts` | The way of a car between the street and its space |
| `src/bus-stop.ts` | Where the sign and the shelter of a bus stop stand, and what stays free around them (PHASE_7_5_PLAN.md §5.6) |
| `src/life.ts` | Draws people, cars, buses and trains, and the parked cars |
| `src/models.ts`, `src/shape.ts` | The shapes of people, cars, buses and trains, after those of Version 1 |
| `src/track.ts` | The track of the train on its pillars, and where its stations are. Pure |
| `src/concert.ts` | Where the stage of a concert stands in a park, its band, its audience and its lights. Pure |
| `src/station.ts` | Where the stairs, the bridge and the pillars of a station fit, clear of everything around them. Pure |
| `src/station-shape.ts` | The shapes of the three designs: glass, brick, and wood with a garden roof |
| `src/climb.ts` | The way over the stairs of a station to a free spot on the platform, and back. Pure |
| `src/pick.ts` | Which house a ray meets, or who is nearest to it |
| `src/scene.ts` | Everything that stands in the city, for the picture, for the shadows and for the lamp light |
| `src/squares.ts` | Everything that stands in the city, sorted into squares of 40 m |
| `src/sight.ts` | What a camera sees, with some room around it |
| `src/lens.ts` | Glow, blur, darker corners, and the way of the picture onto the canvas |
| `src/quality.ts` | The table of the four levels of quality |
| `src/sharpness.ts` | How many pixels are drawn for each point. Less when pictures come late. Pure |
| `src/batch.ts` | Many things of one shape in one draw call |
| `src/trees.ts` | The shapes of the trees, each with five levels of detail |
| `src/shaders.ts`, `src/materials.ts` | The shaders of Version 1, cut down to what is used, and the textures that they paint when the page starts |
| `src/speed.ts` | For the speed check: a crowd of 1,000 people, and how to sum up many times. Pure |
| `src/view.ts` | The canvas: mouse, trackpad and touch, light, and drawing. It draws only when something has changed |

**A house of the view is not the outline on the flat map.** It is the best rectangle in the lot that is clear of roads and pavements, and at least 6 × 6 m.
In an old town, about one of 4,000 lots is too narrow for that. Its house takes a part of the pavement, and never a part of the road.

**How a picture is made.** The shadows of the sun or the moon are drawn into a picture of 4096 × 4096 points, and the light of all lamps from above into one of 2048 × 2048. Both
follow the camera in whole points and in few sizes. Shadows have a soft edge of about 30 cm, as in Version 1, however near the camera is. So shadows stay calm, and both are drawn again only when the camera has moved far enough or the light has changed. On a rainy night, the clouds hide the moon, so the shadows are not drawn at all. Then
the sky and the city are drawn into a picture with four samples for each point, and the lens puts it onto the canvas.

**Rain.** The answer to `city.moves` says whether it rains. The rain begins within 2.5 seconds, and the ground is dry again 12 seconds after it. The sky gets grey, the sun weak, and some lamps go on. Half of the people open an umbrella, not all at once.
Whoever stands on their line for longer than any light is red waits for the rain to stop, so the view puts them in front of the next door, at most 9 m away, next to each other along the wall. They are back on their line when they walk on. The drops are 1,600 streaks in a box around what the camera looks at, moved by the shader alone.
Puddles are where Version 1's noise is high, on roads, pavements and squares, but not on grass. Houses are dry inside and outside, and nothing splashes.

**The mirror.** For puddles and wet stones, the city is drawn once more from a camera that is as far below the street as the real one is above it, at half of the size. It shows the things that also throw shadows, because these are around the same place and have simple shapes: solid leaves, and people and cars as they look from far away. So nothing has to be chosen twice.
It fades out when the camera is between 280 and 420 m away, where nobody can see a puddle. All water lies at one height, 8 cm above the road, so on the pavement a reflection is up to 14 cm beside its place.

**The lens** follows Version 1. Everything brighter than 0.8 glows: it is kept at half of the size with its smaller copies, and added up at a quarter of the size. The blur at the upper and lower edge has 24 looks, at half of the size. The darker corners have six looks for each point, and need the depth of the picture. They are only in Ultra.

**The levels of quality** are one table (`quality.ts`). The level never changes by itself. Within High and Medium, only the sharpness goes down and up again.

**Only what is in sight is drawn.** The scene copies the things of all squares in sight into one batch for each shape. So a picture needs about 30 draw calls, however many squares there are. It chooses again only
when the camera has moved by 3% of its distance or turned by 3 degrees, and once when it stops. Trees have five levels of detail by the distance of their square. The distances are those of High; Low halves them, and Ultra doubles them. From 170 m on, their leaves are solid pieces, because the graphics chip must draw everything behind leaves that are cut out. The signs and roofs of houses are drawn at every distance, and doors, lamps and what stands in gardens end at 700 m. The light changes at most ten times a second.

**How everything moves.** The simulation says for each person, car, bus and train what it does from which moment on: it moves along a line, it waits, it comes along with somebody, or it ends. The picture is 0.2 seconds
behind the last answer, so it knows what comes next. `motion` puts people beside each other and into rows where they wait, and cars into lanes, one behind the other. A car for which its street has no room is held back, and so is a car that drives past a line to its building (PHASE_6_PLAN.md §5.1.1).
From the second picture on, each car follows its place smoothly, and never goes back. When more than two seconds of the city lie between two pictures, as at 600×, everything stands at once where it belongs.

**How they keep apart** (PHASE_7_PLAN.md §5.1, ADR-045). The simulation knows no width of people, so the picture makes room, and never tells the simulation.

- *People* (`apart.ts`) keep to the right of their line, and two who come closer than 62 cm both move aside, at most 1 m a second and 1.25 m far. Families stay together. At a zebra crossing and at a stop, they wait in rows.
- *Cars and buses* (`motion.ts`) have a gate before each crossing, and before the pavement at their building. It opens when nobody will be in front of them. Afterwards they catch up as from a line.
- *People wait for vehicles, too:* for one that is still on the crossing, and for one that crosses the pavement. They stop up to about 3 m behind their place, look for a way past it, and catch up at most half as fast again.
- *Nobody waits forever.* A vehicle goes slowly, and people make room, after 20 seconds at a building, 5 seconds on a street, and 2 seconds where it stands in the way of others. At a crossing it waits up to 45 seconds, while people have green. The same when it is more than 120 m behind.
- *Nobody overtakes in a lane.* Cars keep the order in which they stand, also when the simulation sends the one behind on first. A car stays at its line while others stand right behind the crossing, so it does not stop on a zebra crossing.
- *For a fire engine,* cars go up to 0.6 m to the side, also those that stand.
- *A car that is late does not jump.* It drives to the end of its street before it follows the simulation over the crossing. Only one that is still 120 m behind then leaves the picture and comes back at its place: 5 to 24 in ten minutes of the evening, in a whole city.
- *Far away, half of everything for each picture:* the cars of a street that is more than 150 m from the camera are placed in every second picture, and so is everybody who walks alone there.
- *Only what can be seen:* people make room for each other within 150 m around the camera, and only while the city goes slower than about 25×. From 30× on, only the sides and the rows stay.

**Cars in car parks** (PHASE_7_PLAN.md §5.2). `city.now` says whose car is in which space, and who is on the way to one. `carpark.ts` leads a car from the edge of the car park forwards into its space, and backwards out of it and then forwards to the street. It uses the minute that the simulation gives for parking and for getting in.

- *One after the other:* cars leave behind each other, in the order of their times. Whoever comes in goes first, and waits on the street for at most 20 seconds while others drive in the lane.
- *Too late:* a car that has not left its space 10 seconds after its time leaves out of sight, as at a building without spaces. At 17:00, that is about one in seven. In the lane and on the curve to the street, no car vanishes.
- *Over the other half of the street* to a car park on the left, a car waits until nobody comes.
- *People leave the way in free:* a queue at a stop has a gap there.
- *Not shown:* people do not walk through the car park. They get in and out where the simulation has its entrance, at the pavement. A car park right after a crossing has no room for the turn from that side (3 to 7% of all ways in), so these cars leave the picture at the pavement and stand in their spaces at once. The same happens from 30× on, and at buildings without spaces, as before.

**Stations** (PHASE_7_PLAN.md §5.3). Each character has its design. `station.ts` tries all places on the pavements around a crossing, and takes the best one for each platform where the stairs touch no building and block no zebra crossing and no way into a car park.

- *A platform without a place for stairs* (3 in 100) gets a bridge over the track from the other platform. Nobody walks over it.
- *In the minute that the simulation gives for the stairs,* `climb.ts` leads people from their stop below over the pavement and the zebra crossings to the stairs, up, and to a spot of their own on the platform. After the ride, they come down in the same way, and at the end of the minute they are back on their line.
- *One platform is used:* the simulation has one place below for both directions, and the train has one track. So everybody takes the stairs with the shortest way, and the other platform stays empty.
- *Not exact:* on this short way, people do not wait for green. Where no better place was free, stairs stand in front of the drive of a family house, and its car goes through them.

**How cars and buses turn.** The front wheels follow the way, and the rear wheels only roll after them, as in Version 1 (`put` in `motion.ts`). In a normal turn, no wheel slides,
a long bus has its rear wheels further inside, and its rear end swings out. The rear wheels of a bus steer, too, against the front wheels and half as far, so it cuts corners less.
There are no forces and no springs. Four limits:

- On a street of 7 m, a bus that turns right still rolls over the corner of the pavement with a rear wheel, up to 2.2 m inside. Without rear wheels that steer, it is 3.2 m.
- A bus that turns round at the end of its line, back into the street it came from, still slides: about 7 m at the rear and 9 m at the front, and it rolls back about 2 m. The crossing is too small for a bus of 12 m to turn round.
- Both front wheels have the same angle, and all wheels of a car turn at the same speed.
- After a complete answer or a jump in time, and always at 600×, a car is put on its way at once, with its rear wheels on the way too.


**Where the picture is not exact.** The simulation has one line for all lanes of a street, and gives each car 7.5 m in it. In the picture, each lane empties at its own speed, and a bus needs 15 m. So in the rush hour of a large city, some cars stand further back in their line than in the simulation. While many cars go over a crossing, two of them can touch for a moment.
Over a day (`LIFE_SIZE=city`), when the view has watched for three minutes, 1 to 1.6% of the cars and buses are more than a car length away from their place, another 0.2 to 0.4% because they wait for people or catch up after it, and 0.2% or fewer touch another one. A view that has just begun in the rush hour of a large city does not know the lines of cars yet: 6% were away from their place after 15 seconds, and 3% after another minute.

People and vehicles still touch now and then: in ten minutes of the evening 25 to 36 pairs in a large city instead of 450 to 780, and in the morning 15 to 52 instead of 110 to 280. Most of them cross the street straight from a door, through a line of standing cars. They can wait only 3 m behind their place and go 1.25 m aside, and that is not always enough to get past a car or a bus. In the crowds after 17:00, 0.4 to 0.9% of the people are closer than 40 cm to somebody else. In the grid city of seed 2, it is 1.5%, because of one bus stop with very many people.

**Smooth before sharp.** While the view draws all the time, it counts pictures that come more than 20 ms after the one before. When more than 5% of 60 are late, it goes one step down, in High from 1.75 pixels for each point to 1.5 and 1.25. After ten good seconds, it tries more again.

Everything is in metres. In the layout, `y` goes to the north. In the scene, heights are `y`, and the north is at `-z`.

Tests: `test/` has the camera, the scene, small cities, and cars and a bus in small worlds with fixed choices, and how people keep apart: two people, a crowd, a door, a zebra crossing, a bus stop. `apps/web/test/life.test.ts` compares a whole day of a town of each character with the simulation, at random moments
(`LIFE_SIZE=city` for large cities). `apps/web/test/layout.test.ts` checks 100 real towns and 3 real cities of each character
(`CITY_SEEDS=100` for as many cities), and `apps/web/e2e/app.spec.ts` opens all of them in Chromium.
