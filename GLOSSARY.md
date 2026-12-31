# RaceView

The shared language for a static Formula 1 race replay. A race is a pre-baked sequence of positions and events; the browser only plays it back.

## Replay

**Race window**: The interval from the winner's start to the winner's chequered flag. Every race clock value is relative to the start of this window.

**Completed race**: A race session that has finished and was not cancelled. Every completed race of a covered season is listed; the announced calendar contains more.

**Round**: A race's official number in its season, counted over the races that took place. A cancelled race has no round.

**No replay**: The state of a completed race whose source data is too incomplete to play back. The race is listed with the reason and cannot be opened. A race that plays with known faults has a data warning instead.
_Avoid_: missing race, unavailable race

**Data warning**: A known fault in a race's source data, shown to the viewer alongside the replay. The race stays available; the warning says what may look wrong.
_Avoid_: disclaimer, broken race

**Frame**: One second of race time containing every driver's position, lap, race position, tyre, and car telemetry. The client interpolates between frames; a frame is not a rendered video frame.

**Frozen position**: A position sample that repeats the car's previous x/y while the car is moving. The feed has stopped updating the car's place; the car has not stopped. A car that really stands still, in its pit box or after a retirement, does not have a frozen position.
_Avoid_: stuck, stale

**Playback time**: The current offset from the start of the race window, in seconds. It is independent of wall-clock time.

**Local time**: The time of day at the circuit at the current playback time. It is never the viewer's own time.
_Avoid_: track time (it can be confused with lap time), race time (the race clock counts from the start of the race window)

**Playback speed**: How fast race time advances relative to wall-clock time, from 1× to 20×.
_Avoid_: speed

**Track status**: The marshalling state at a point in the race window: green, yellow, safety car, virtual safety car, or red flag.

**Stoppage**: The part of a race from a red flag until the race resumes. The race clock runs on through it.
_Avoid_: red flag (for the length of time), suspension

**Race position**: A driver's official place in the running order, from 1 to 20. The replay uses the timing feed, not a recomputation from geometry.

**Interval**: The time in seconds between a driver and the nearest running car ahead in race position. It is how long ago that car passed the point where the driver is now. A driver one or more full laps behind that car has an interval in laps, not seconds.
_Avoid_: delta, gap (for the car ahead)

**Gap**: The time in seconds between a driver and the race leader, measured the same way as the interval. A driver one or more full laps behind has a gap in laps, not seconds.
_Avoid_: delta, interval (for the leader)

**Lap time**: The duration of one lap by one driver, from crossing the line to crossing it again. Never a race clock value.

**Fastest lap**: The shortest lap time any driver has set so far in the race. It changes hands each time a driver beats it.
_Avoid_: purple lap (for the record itself)

**Lap chart**: A chart of each driver's race position at the end of each lap. It shows only the laps completed by the current playback time.
_Avoid_: position chart

**Tyre chart**: A chart of each driver's stints, lap by lap, in the order of race position. It shows only the stints up to the current playback time, with the lap in progress. It shows what happened, never a team's plan.
_Avoid_: strategy view, tyre strategy

**Places gained**: The recent change in a driver's race position. It counts places, never time.
_Avoid_: delta

## Ghost race

**Ghost race**: A race of another season at the same circuit, earlier or later, shown over the open race as ghost cars. Both races start together and run at the same rate, with the stoppages of both left out, so one can be laps ahead of the other. Only its cars are shown: the race positions, events, track status and weather are always those of the open race.
_Avoid_: last year's race (it can be any other season), comparison race

**Ghost car**: A car of the ghost race, drawn translucent on the open race's track.
_Avoid_: ghost (alone), shadow

**Labelled ghost car**: The one ghost car with a label, such as `VER 2025`, and the one the ghost gap is measured to. It is the winner of the ghost race until the viewer chooses another. It is never the followed driver.
_Avoid_: selected ghost, followed ghost

**Ghost gap**: The time between the followed driver and the labelled ghost car passing the same point on the same lap, with the stoppages of both races left out. It is always a time, even when the two are more than a lap apart.
_Avoid_: gap (alone), interval, delta

## Camera

**Free view**: The camera the viewer moves over the circuit like over a map: move, turn, tilt, and zoom.
_Avoid_: orbit view, free orbit

**Top-down view**: The camera that looks straight down on the circuit. The viewer can move, turn, and zoom it, but never tilt it.
_Avoid_: map view, 2D view

**Follow view**: The camera that chases the followed driver. The viewer does not move it.
_Avoid_: chase view, onboard

**Overview**: The place of the camera from which the whole circuit shows, in the free view or the top-down view. Every race starts there.
_Avoid_: default view, reset, home

**Compass**: The dial over the track that shows where north is in the current view. In the free view and the top-down view, clicking it turns the view until north is up, without a change of place, zoom, or tilt. In the follow view it only shows the direction.
_Avoid_: reset, north button

## Telemetry

**Car telemetry**: The followed driver's one-second engine and control samples: car speed, gear, throttle, brake, and DRS state.

**Followed driver**: The driver the follow view chases: the selected driver, or the race leader when no driver is selected.

**Car speed**: The car's velocity in km/h at the current playback time, as reported by the car feed; not the playback rate.
_Avoid_: speed (alone), velocity

## Events

**Overtake event**: A change of race position where the gaining driver takes one place from another driver while both are on track, on the same lap, and outside a pit window.

**Lead-in**: The race time between the point the replay seeks to and the selected event. It is longer for an overtake event, because the timing feed usually records the change of race position after the cars have passed on track.
_Avoid_: margin, offset

**Pit stop**: A driver's visit to the pit lane, with the lap, the race clock time of the pit exit, its pit lane duration and stop duration, and the tyre compounds before and after where known.

**Stint**: The laps a driver completes on one set of tyres. It ends when the set is changed, in a pit stop or under a red flag. A visit to the pit lane without a tyre change does not end it, and a new set of the same compound starts a new one.
_Avoid_: run, tyre phase

**Tyre age**: The number of laps a set of tyres has done, including laps from before the race. A set can already have an age when a stint starts.
_Avoid_: tyre life, tyre wear

**Pit window**: The time around a pit stop when a change of race position belongs to the stop and not to an overtake. It runs from just before the pit entry until the car is back up to speed after the pit exit.

**Pit lane duration**: The seconds a driver spends in the pit lane on a pit stop, from pit entry to pit exit. This is what "pit time" means.
_Avoid_: pit time (ambiguous with the race clock time of the stop), lane time

**Stop duration**: The seconds the car stands stationary in its pit box during a pit stop. Always shorter than, and part of, the pit lane duration. Either value may be unknown; an unknown value is never replaced with the other.
_Avoid_: duration (alone), stationary time

**Investigation**: The stewards' review of an incident involving one or more drivers. It ends in a penalty, in no further investigation, or after the race, when the feed does not give its outcome.
_Avoid_: incident (for the review itself), inquiry

**Penalty**: A sanction the stewards give a driver during or straight after the race: a time penalty in seconds, a drive-through, or a stop-go. It never changes the race position the replay shows.
_Avoid_: punishment, sanction

**Outstanding penalty**: A penalty the driver has not yet served. A time penalty still outstanding at the finish is added to the driver's race time.
_Avoid_: pending penalty, open penalty

**DNF**: A driver who did not finish. Their car stays in the replay until their retirement.

**Retirement**: The moment a DNF's car stops for good, with the place it stopped and the race position held at the end of the last completed lap. When no stop is known, it is the end of that lap. The cause is never stated, because the feed does not give one.
_Avoid_: crash, breakdown

## Result

**Official result**: The published final order of a race, with every penalty and disqualification applied. It is the source's own final result, never calculated from the penalties. It does not change the race position the replay shows.
_Avoid_: classification (alone), final race position

**Finish order**: The order in which the cars finished on track, before the penalties and disqualifications of the official result. It comes from the times at which the cars crossed the line, not from the replay, which ends at the winner's chequered flag.
_Avoid_: provisional result (it can already have penalties in it), grid

**Result change**: The places a driver gains or loses between the finish order and the official result. It shows what penalties and disqualifications did, never what happened on track.
_Avoid_: places gained (a recent change during the race), delta

**Disqualification**: The removal of a driver from the official result, which moves every driver behind them up a place. It is not a penalty, and the source gives no reason for it.
_Avoid_: DNF (that driver did not finish), exclusion

**Finish screen**: The view of the official result that opens when playback reaches the end of the race window. It cannot be opened earlier, so it never gives the result away.
_Avoid_: results page, podium

## Geometry

**Corner marker**: A numbered point supplied by the circuit metadata, used to label turns, to locate an overtake, and to bring a turn into view. A circuit whose metadata has no corners has none.

**Sector straight**: A location label used when an overtake is not close enough to a corner marker. The sector is an approximation from thirds of the lap, not the official timing sector.

**Elevation exaggeration**: The vertical scale applied to the track's real elevation. It makes gradients visible at the scale of a whole circuit.

**Track edge line**: The white line along each side of the track, marking its limits. It is not a kerb, which lies outside it.
_Avoid_: border, outline

**Side-by-side section**: Two parts of the lap that run next to each other, closer together than the track is drawn wide. Each part is trimmed on its inner side so both stay visible. A bridge, where the track passes over itself, is not one.
_Avoid_: joined track, merged straight

**Elevation curtain**: The translucent wall that falls from the track's edges to the ground. Its height shows how high the track is at that point.
_Avoid_: shadow, waterfall

**Track style**: How the track view is drawn. **Scenic** shows solid ground and the scenery; **Simple** shows the bare track with the elevation curtain. A circuit without scenery has only Simple.
_Avoid_: real track, 3D mode

**Scenery**: Everything drawn around the track: grandstands, buildings, trees, gravel traps, runoff, kerbs, barriers, the pit lane, and the garages. It belongs to the circuit, not to a race, and never affects the replay. What stands above the ground fades where it would hide the track.
_Avoid_: environment, props, decoration

**Grandstand**: A spectator stand at a place where the map data has one. A circuit with few mapped grandstands shows few; none are invented.
_Avoid_: stand (alone), tribune

**Building**: A real building near the circuit, at its place and with its outline from the map data. Its height is the mapped one, or an estimate when the map has none.
_Avoid_: house, tower, skyscraper

**Skyline**: The high buildings further from the track than the other scenery reaches, such as downtown Singapore.

**Gravel trap**: A gravel area beside a corner, at a place where the map data has one. Like a grandstand, it is never invented.
_Avoid_: sand, bunker

**Runoff**: The paved area outside a corner without a gravel trap. Its place is estimated from the shape of the corner, and street circuits have none.

**Kerb**: The red and white strip inside a corner and outside its exit. Its place is estimated from the shape of the corner, because the map data has no kerbs.
_Avoid_: curb, rumble strip

**Garages**: The row of buildings along the pit lane, beside the part where cars make their pit stops.
_Avoid_: pit boxes (the places on the pit lane where the cars stop)

**Barrier**: The wall drawn on both sides of the track, behind any gravel trap or runoff. Its position is approximate, because the map data does not cover real barriers reliably.
_Avoid_: guard rail, fence

## Weather

**Rain**: Whether the circuit's weather station measured rain, about once a minute. The feed does not say how hard it rained, or whether it was cloudy: the grey sky of the Scenic style comes with the rain and is an estimate.
_Avoid_: wet race (rain and a wet track can come apart)

**Wet track**: A track surface with water on it, drawn darker and shinier in the Scenic style. The feed does not measure it, so it is estimated from the rain and from the share of cars on intermediate or wet tyres. It stays wet while the cars are on those tyres and then dries slowly, so it can be wet long after the rain, or in a race whose data has no rain.
_Avoid_: rain (for the surface)

**Air temperature** and **track temperature**: What the weather station measured in the air and on the track's surface, in °C.
_Avoid_: temperature (alone)

**Wind**: The wind at the weather station: its speed in km/h, and the direction it comes from.
_Avoid_: speed (alone)

## Light

**Sunlight**: The light in the Scenic track style, from the true position of the sun at the circuit at the current playback time. The sky is clear unless the race's weather data has rain nearby in time, so a dry race with an overcast sky still looks sunny. The Simple style has the same plain light for every race.
_Avoid_: day mode, night mode

**Floodlighting**: The even light along the track when the sun is low or down. It comes on by the height of the sun, not by a list of night races. Its lamps are not drawn, because the data does not say where they stand.
_Avoid_: street lights, stadium lights

**Driver marker**: The clickable dot and code label that represent a driver on the 3D track. Clicking one makes that driver the followed driver.
_Avoid_: dot, car dot

_Avoid_: "track model" for the 3D ribbon; "lap time" for race clock time; "pass" for any position change.
