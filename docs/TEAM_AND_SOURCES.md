# Team
Kashyap Adhikari and Bishesh Subedi designed and built this system.

What the team decided and did together:
- Chose hotels as the lead category, and chose to scrape our own data instead of using a ready-made list.
- Chose the tools: Python for scraping, React for the website and Node.js for the server.
- Decided the features and rules: separate admin and rep pages, routes by start and destination, 8 leads per rep, priority, remarks, availability, working hours and deleting users.
- Used the running system and reported problems, including leads that went past the rep's working hours.

Main part of each person (fill in):
- Kashyap Adhikari:
- Bishesh Subedi:

# Sources
- Hotel names, locations, contacts and some room counts: OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright
- Other room counts and food-service evidence: the hotels' own websites. Each lead in the app links to its page.
- Road distances: OSRM public demo server, using OpenStreetMap roads, https://project-osrm.org
- Peak speed of about 5-10 km/h in Kathmandu: UNESCAP presentation, https://www.unescap.org/sites/default/d8files/event-documents/5-3_Nepal.pdf
- Rules, sample CSV and current route: NEPA Works / Herald College problem statement.
- Software: React, Vite, Leaflet, Python, requests, Beautiful Soup.

# AI disclosure
The team designed and directed the system. Claude Code (Anthropic) was the coding assistant: it wrote most of the code and drafted these documents under the team's direction.
Its output was checked with the automated tests in TEST_EVIDENCE.txt.
Hand checks done by the team (fill in):
