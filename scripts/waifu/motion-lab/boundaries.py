"""Do not interpolate across separate takes concatenated in one source reel.
Indices are the last authoring frame of a range, not a time in the 30 Hz display clock.
Coordinates come from the G inertia split, P9 route, attention and input tables.
"""
CUTS={
    'join':[72,96,120,164,186,208,252],
    'watch':[52,104,156,208,280,324],
    'stride':[67],'lean':[67],'flick':[67],'flinch':[67],
    'nest':[120],'p0':[132],'dream':[72,108,144,204,264],
    'p11':[72,168,264,372,480],
    'p12':[72,93,114,135,156,177,198,219,240,276,312,348],
    'pet':[18,43,168],'alignedpet':[210,235,360],
    'boundary':[36,72,96,144,168,216,252,288,312,360,384],
    'sensitive':[24,48,96,168,180,204,228,276,348],
    'air':[60,108],'carry':[13,30,43,56,69],'release':[24,132],
}
CUTS['alignedrest']=[i+456 for i in CUTS['p12']]
