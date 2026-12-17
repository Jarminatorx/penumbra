# Changelog

## 0.54.0
- Default Wall Height moved to Wall Profile; set it again there.
- A wall with no top and no bottom now counts Default Wall Height from its level's floor. Before, it counted from the light's floor (a token light's elevation).
- Volumetrics reads a token's height as Follow and Soft Shadows do: Wall Profile's height, else the larger of its width and height × the grid distance. A 2×1 token is now 10 ft tall against a spotlight's beam (was 5).
