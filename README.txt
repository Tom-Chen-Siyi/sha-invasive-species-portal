MDOT SHA Invasive Species Knowledge & Decision Support Portal
==============================================================

Open index.html in a modern browser, or serve the folder with a simple local web server:

  python -m http.server 8000

Then visit:
  http://localhost:8000/

Main pages
----------
- index.html: portal dashboard and project overview
- about.html: project framework and six-task workflow
- map.html: Leaflet demonstration map with simulated records and local marker entry
- species.html: priority species library
- species/*.html: four detailed species modules
- identification.html: interactive field identification aid
- compare.html: cross-species comparison
- treatment-library.html: management method library with conceptual SVG illustrations
- seasonal-calendar.html: cross-species survey/treatment calendar
- decision-support.html: interactive preliminary recommendation builder
- action-tracking.html: local demonstration action/status tracking
- references.html: searchable evidence library

Notes
-----
- The four plant photographs and framework figure are local assets supplied with the project.
- Map tiles and the Leaflet library are loaded from the internet. Other portal content remains local.
- Map locations and action records are demonstration data and are not SHA-verified infestation records.
- Browser-local edits are stored with localStorage and do not connect to SHA systems.
- Treatment diagrams are conceptual illustrations, not product labels, engineering specifications, or authorization.
