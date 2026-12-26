# 3-minute pitch and judge questions

Set up before you start: admin logged in on one window, a sales rep in a private window with no route chosen, and `web/dist/index.html` open as the offline backup.

## 0:00-0:45 Scoring and visit length (Person A)
> "A sales rep has one day. Who should they visit? We scraped 566 hotels from OpenStreetMap and read 60 hotel websites. After removing repeats, we had 530 leads."

- Offline planner > **Leads**. Show one hotel: "Every point has its evidence. If we found no evidence, we gave no points."
- **How it works**: "The value of a visit peaks at 18 minutes, where the derivative is zero. Of the lengths we may use, 20 is best."

## 0:45-2:10 The route (Person B)
- **Route**: "12 hotels, 98 points. A rep who always drives to the nearest hotel gets 62."
- "It costs 11.9 km more driving."
- "Our first route also scored 98 but had a 7% chance of staying on time. We added spare time. It keeps all 98 points, drives 4 km more, and has an 88% chance."
- Official sample file: 42 points against 34 for the current route, and 16 km against 18.

## 2:10-3:00 One test and one limitation (Person A)
- Rep window: choose Thamel to Baudha with 2.5 hours, then change it to 4. "Calculus sets 20 minutes per visit, so working hours decide how many hotels fit. No two reps ever get the same one."
- Admin window: the rep's route appears within a few seconds.
- "We tested six reps asking for the same leads at the same moment. No lead was given out twice."
- Limitation: "Weekly demand and delay ranges are our assumptions. A real company would replace them with sales data."

## Likely questions

**How did you differentiate V(t)?**
Quotient rule on 75t/(t+12): (75(t+12) - 75t)/(t+12)^2 = 900/(t+12)^2. Subtract 1 for the -t term. Set to zero: (t+12)^2 = 900, so t = 18.

**How do you know 18 is a maximum?**
V''(t) = -1800/(t+12)^3, which is negative. The endpoints are also lower: V(10) = 24.09 and V(30) = 23.57, against V(18) = 27.

**Why 20 and not 18?**
Only 10, 15, 20, 25 and 30 are allowed. V(20) = 26.875 beats V(15) = 26.667.

**Is your route really the best?**
For the sample file, yes. The search rules out a route only when it cannot win, and it matches trying every order on the 10-row file. For the 12-hotel day, 98 points is the highest possible under our scoring, but a slightly shorter order may exist.

**Where does the 88% come from?**
1,000 simulated days. Each drive takes 80% to 200% of the planned time and each visit 15 to 30 minutes. Those ranges are our assumption.

**Why is the sample route only 1% likely to be on time?**
The brief asks for the most points, so the route returns at exactly 12:00 with nothing to spare. The current route gets 4%.

**How do you stop two reps getting the same lead?**
The database allows one owner per lead and eight slots per rep. Each assignment is one locked transaction, so a second rep waits, then sees what is left.

**How does a lead qualify for a rep's route?**
It must be within 1 km of the straight line from start to destination. High priority goes first, then score, then closeness.

**How do working hours change the number of leads?**
Calculus fixes the visit at 20 minutes. We add the best hotels on the way, counting 20 minutes each plus driving and waiting, until the hours or the 8-lead limit run out. In our test, Thamel to Baudha gave 2 leads in 1.5 hours, 5 in 2.5 hours and 8 in 4 hours. The numbers change as leads are taken.

**Is scraping these sites allowed?**
OpenStreetMap is open data and we credit it. We read hotel websites only where their robots.txt allows it. We avoided Google Maps because its terms do not allow scraping.

**What did AI do?**
We designed the system: the lead category, the tools, the features and the rules. We used the running system and reported problems. Claude Code was our coding assistant and wrote most of the code under our direction.
