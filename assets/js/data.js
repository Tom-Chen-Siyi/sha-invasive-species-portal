window.PORTAL_DATA = {
  species: {
    callery: {
      slug: "callery-pear",
      name: "Callery pear",
      scientific: "Pyrus calleryana",
      image: "assets/images/callery.png",
      detailImage: "../assets/images/callery.png",
      color: "#2f6db2",
      type: "Deciduous tree",
      unit: "Tree / thicket",
      priority: "High roadside concern",
      intro: "A fast-growing ornamental tree that has spread widely into disturbed ground and transportation corridors. Spring bloom creates a strong survey window, while dense thickets and brittle branches can create operational concerns.",
      habitat: ["Open roadside edges", "Medians and slopes", "Disturbed ground", "Former landscaping areas"],
      spread: ["Bird-dispersed fruit", "Cross-pollination among cultivars", "Abundant viable seed", "Rapid establishment in open sites"],
      identification: [
        "Dense clusters of white flowers in early spring, often before many native trees leaf out",
        "Glossy, broadly oval leaves with finely toothed margins",
        "Compact to rounded crown in open-grown trees",
        "Some stems and branches may carry thorn-like spurs"
      ],
      confusion: ["Other white-flowering roadside trees", "Serviceberries", "Native plums and cherries"],
      impacts: [
        {title:"Roadside safety", text:"Dense growth can reduce sight distance; brittle branch structure can increase storm-related debris risk."},
        {title:"Maintenance", text:"Thickets can restrict access and increase the effort needed for mowing, inspection, and follow-up treatment."},
        {title:"Ecology", text:"Rapid growth and dense stands can suppress native vegetation and reduce plant diversity."}
      ],
      surveyMonths: [4,5],
      treatmentMonths: [8,9,10],
      management: [
        {name:"Hand pulling", use:"Seedlings in moist soil", timing:"Spring or after rain", evidence:"Practice guidance", caution:"Remove the root system and monitor the site."},
        {name:"Foliar treatment", use:"Low-to-moderate density saplings under about 10 ft where desirable vegetation is limited", timing:"Late summer to early fall, before leaf coloration", evidence:"Moderate-to-strong", caution:"Avoid non-target plants and follow approved product labels."},
        {name:"Cut-stump", use:"Larger stems or trees mixed with desirable vegetation", timing:"Can be used year-round; formulation and seasonal performance vary", evidence:"Strong", caution:"Treat the stump promptly and monitor resprouts."},
        {name:"Basal bark / stem treatment", use:"Accessible stems where targeted treatment is preferred", timing:"Growing season; follow product and SHA guidance", evidence:"Moderate", caution:"Thorny spurs and dense stems may complicate close work."}
      ],
      pathway: [
        "Mark target trees during spring bloom when identification is easier.",
        "Classify the infestation as seedling, sapling, mature tree, or thicket.",
        "Use foliar treatment for suitable sapling stands; use targeted stem or cut-stump treatment for larger trees.",
        "Revisit the site to check for resprouting and seedling recruitment.",
        "Replant or encourage native cover where reinvasion risk is high."
      ]
    },
    bamboo: {
      slug: "running-bamboo",
      name: "Running bamboo",
      scientific: "Phyllostachys, Pseudosasa, Bambusa, and Pleioblastus spp.",
      image: "assets/images/bamboo.png",
      detailImage: "../assets/images/bamboo.png",
      color: "#158a8a",
      type: "Large grass",
      unit: "Colony / patch",
      priority: "Containment intensive",
      intro: "A group of bamboos that spread through long underground rhizomes. Colonies can extend beyond the visible stand, making containment, repeated treatment, and follow-up central to management.",
      habitat: ["Sunny roadside edges", "Fence lines", "Property boundaries", "Disturbed slopes and ROW"],
      spread: ["Long underground rhizomes", "New culms emerging beyond the stand", "Lateral colony expansion", "Persistent underground reserves"],
      identification: [
        "Jointed, hollow culms with clear nodes",
        "Narrow evergreen or semi-evergreen leaves on branching stems",
        "Dense colony form rather than isolated stems",
        "New culms emerge rapidly in spring"
      ],
      confusion: ["Clumping bamboo", "Giant reed", "Other cane-forming grasses"],
      impacts: [
        {title:"Infrastructure", text:"Rhizome expansion can enter adjacent areas and may interfere with roadside infrastructure and property boundaries."},
        {title:"Access", text:"Dense colonies can restrict inspection, mowing, and maintenance access."},
        {title:"Ecology", text:"Thick stands can exclude native vegetation and alter soil processes."}
      ],
      surveyMonths: [3,4,5,6,7,8,9,10],
      treatmentMonths: [9,10],
      management: [
        {name:"Rhizome containment", use:"Where immediate eradication is not feasible", timing:"Install and inspect throughout the year", evidence:"Practice guidance", caution:"Barrier continuity and regular inspection are essential."},
        {name:"Excavation", use:"Small or accessible colonies where full removal is practical", timing:"Any workable season", evidence:"Practice guidance", caution:"Disruptive, expensive, and difficult for large established stands."},
        {name:"Repeated cutting", use:"Long-term depletion of underground reserves", timing:"Repeated during active growth", evidence:"Limited-to-moderate", caution:"A single cutting is not sufficient; treatment may take years."},
        {name:"Foliar systemic treatment", use:"Regrowth after cutting or intact foliage where spray can be controlled", timing:"Mid-September to mid-October is a reported high-value window", evidence:"Limited peer-reviewed evidence", caution:"Imazapyr can affect nearby hardwoods; follow approved label and site restrictions."}
      ],
      pathway: [
        "Map the visible colony and inspect beyond the edge for new culms.",
        "Choose containment, suppression, or full removal based on access, size, and adjacent property conditions.",
        "Use excavation for small feasible colonies or repeated cutting plus systemic treatment for larger stands.",
        "Inspect barriers and the colony edge for escaping rhizomes.",
        "Continue monitoring for several growing seasons."
      ]
    },
    phragmites: {
      slug: "phragmites",
      name: "Phragmites",
      scientific: "Phragmites australis",
      image: "assets/images/phragmites.png",
      detailImage: "../assets/images/phragmites.png",
      color: "#c98a20",
      type: "Tall perennial grass",
      unit: "Stand / patch",
      priority: "Wet ROW management",
      intro: "A tall wetland grass that forms dense stands in ditches, drainage swales, stream margins, and other moist rights-of-way. Effective suppression is usually multi-year and should include recovery of desirable vegetation.",
      habitat: ["Roadside ditches", "Drainage swales", "Wetlands and stream margins", "Dredge spoil and disturbed moist soil"],
      spread: ["Wind- and water-dispersed seed", "Underground rhizomes", "Stolons", "Fragments moved by disturbance"],
      identification: [
        "Tall cane-like stems that can reach approximately 15 ft",
        "Large feathery flower plumes appearing in summer",
        "Dense, nearly continuous stands in wet or seasonally wet areas",
        "Persistent dry stems and plumes can remain visible in winter"
      ],
      confusion: ["Native Phragmites lineages", "Cattails", "Giant reed and other tall wetland grasses"],
      impacts: [
        {title:"Drainage", text:"Dense stands and accumulated litter can complicate drainage access and alter wet-site hydrology."},
        {title:"Visibility", text:"Tall growth can block sight lines in ditches, intersections, and other constrained areas."},
        {title:"Ecology and fire", text:"Dense monocultures displace native plants and can create large amounts of dry biomass."}
      ],
      surveyMonths: [6,7,8,9,10,11,12],
      treatmentMonths: [8,9,10],
      management: [
        {name:"Foliar aquatic-approved herbicide", use:"Established stands where chemical treatment is permitted", timing:"Often most useful in late summer or fall", evidence:"Strong", caution:"Aquatic and wetland settings require approved products and site-specific compliance."},
        {name:"Integrated treatment", use:"Dense stands needing biomass reduction and repeated control", timing:"Plan across multiple years", evidence:"Strong", caution:"Mechanical work alone usually does not provide durable control."},
        {name:"Excavation", use:"Small sites or projects where complete physical removal is justified", timing:"Site dependent", evidence:"Effective but resource intensive", caution:"Disturbance can spread fragments if material is not contained."},
        {name:"Native revegetation", use:"After suppression to reduce reinvasion and secondary invasion", timing:"After herbicide residual and site conditions allow", evidence:"Strong management need", caution:"Select species suitable for hydrology and maintenance access."}
      ],
      pathway: [
        "Map the entire stand and note water, drainage, and access constraints.",
        "Use a multi-year plan rather than a one-time treatment.",
        "Apply approved foliar treatment during a suitable late-season window.",
        "Use mowing, cutting, or biomass removal only as an integrated or safety-support measure.",
        "Revegetate with native species and inspect for reinvasion or secondary weeds."
      ]
    },
    tree: {
      slug: "tree-of-heaven",
      name: "Tree-of-heaven",
      scientific: "Ailanthus altissima",
      image: "assets/images/tree-of-heaven.png",
      detailImage: "../assets/images/tree-of-heaven.png",
      color: "#c94b55",
      type: "Large deciduous tree",
      unit: "Tree / clonal patch",
      priority: "Resprouting risk",
      intro: "A fast-growing tree that spreads through abundant seed and root sprouting. Cutting without systemic treatment can stimulate vigorous regrowth, so control must target the root system and include follow-up.",
      habitat: ["Disturbed slopes", "Behind guardrails", "Urban and rural roadside soils", "Edges and infrastructure corridors"],
      spread: ["Wind-dispersed seed", "Root sprouts", "Stump sprouts", "Expanding clonal colonies"],
      identification: [
        "Very large compound leaves with many leaflets",
        "Distinct glandular teeth near the base of each leaflet",
        "Clusters of winged seeds on female trees, often persisting into winter",
        "Strong odor from crushed leaves or twigs"
      ],
      confusion: ["Native sumacs", "Black walnut", "Ash and other compound-leaved trees"],
      impacts: [
        {title:"Roadside operations", text:"Rapid growth on slopes and behind guardrails can restrict access and create repeated maintenance needs."},
        {title:"Infrastructure and hazards", text:"Shallow roots and brittle/self-pruning branches can contribute to infrastructure and debris concerns."},
        {title:"Ecology", text:"Dense stands and allelopathic compounds can suppress neighboring native vegetation."}
      ],
      surveyMonths: [6,7,8,9,10,11],
      treatmentMonths: [7,8,9,10],
      management: [
        {name:"Hack-and-squirt / stem injection", use:"Established stems where standing dead trees do not create a hazard", timing:"Late growing season is often preferred", evidence:"Strong and consistent", caution:"Plan for the condition and later removal of dead stems."},
        {name:"Basal bark", use:"Smaller accessible stems, often under about 6 in diameter", timing:"Growing season or accessible dormant-season conditions depending on method", evidence:"Mixed across studies", caution:"Performance varies by herbicide, formulation, and site."},
        {name:"Cut-stump", use:"Sites requiring immediate removal of stems", timing:"Year-round with seasonal considerations", evidence:"Moderate-to-strong", caution:"Treat immediately; cutting alone can produce dense root and stump sprouts."},
        {name:"Biological control", use:"Future option under research", timing:"Not currently an approved operational method in Maryland", evidence:"Promising research", caution:"Do not use unapproved agents."}
      ],
      pathway: [
        "Identify seed-producing trees and the full extent of connected sprouts.",
        "Avoid cutting alone.",
        "Use a systemic stem treatment when the tree can remain standing safely, or immediate cut-stump treatment where removal is necessary.",
        "Inspect the surrounding area for root sprouts and seedlings.",
        "Retreat regrowth and continue monitoring in later seasons."
      ]
    }
  },
  sites: [
    {id:"INV-CP-014", species:"callery", corridor:"I-270 NB", district:"District 3", lat:39.094, lng:-77.201, priority:"High", status:"Needs confirmation", date:"2026-04-18", source:"Dash-cam screening", confidence:0.86, unit:"Dense thicket", size:"Approx. 65 m corridor length", recommendation:"Mark during bloom; confirm field conditions and plan late-summer targeted treatment."},
    {id:"INV-PH-006", species:"phragmites", corridor:"I-95 SB", district:"District 4", lat:39.351, lng:-76.436, priority:"High", status:"Scheduled", date:"2026-07-06", source:"GIS review", confidence:0.92, unit:"Drainage stand", size:"Approx. 0.4 acre", recommendation:"Develop a multi-year wet-site treatment and native revegetation plan."},
    {id:"INV-TOH-021", species:"tree", corridor:"I-70 EB", district:"District 7", lat:39.426, lng:-77.354, priority:"High", status:"Field confirmed", date:"2026-06-29", source:"Field observation", confidence:0.98, unit:"Clonal patch", size:"18 mature stems + sprouts", recommendation:"Use root-system-targeted stem treatment; avoid cutting alone."},
    {id:"INV-RB-004", species:"bamboo", corridor:"MD 28", district:"District 3", lat:39.116, lng:-77.294, priority:"Medium", status:"Monitoring", date:"2026-05-22", source:"Maintenance report", confidence:0.95, unit:"Road-edge colony", size:"Approx. 28 × 12 m", recommendation:"Map colony edge, inspect adjacent property, and evaluate containment versus removal."},
    {id:"INV-CP-019", species:"callery", corridor:"US 50 EB", district:"District 5", lat:38.991, lng:-76.668, priority:"Medium", status:"New detection", date:"2026-04-24", source:"Dash-cam screening", confidence:0.78, unit:"Scattered trees", size:"9 candidate trees", recommendation:"Field-confirm during future survey and classify by size."},
    {id:"INV-PH-011", species:"phragmites", corridor:"MD 32", district:"District 7", lat:39.201, lng:-76.988, priority:"Medium", status:"Monitoring", date:"2026-07-19", source:"Field observation", confidence:0.99, unit:"Ditch patch", size:"Approx. 95 m²", recommendation:"Track expansion and confirm access and wetland restrictions before treatment."},
    {id:"INV-TOH-008", species:"tree", corridor:"I-97 NB", district:"District 5", lat:39.063, lng:-76.629, priority:"Medium", status:"Treated", date:"2026-07-01", source:"Maintenance record", confidence:1.0, unit:"Roadside trees", size:"7 stems", recommendation:"Schedule follow-up inspection for root sprouts."},
    {id:"INV-RB-009", species:"bamboo", corridor:"MD 5", district:"District 5", lat:38.712, lng:-76.887, priority:"High", status:"Needs confirmation", date:"2026-06-08", source:"Public report", confidence:0.65, unit:"Large colony", size:"Extent unknown", recommendation:"Confirm ownership, map visible and underground spread indicators, and assess access."},
    {id:"INV-CP-028", species:"callery", corridor:"I-695", district:"District 4", lat:39.294, lng:-76.722, priority:"High", status:"Scheduled", date:"2026-04-12", source:"Field observation", confidence:1.0, unit:"Dense thicket", size:"Approx. 0.6 acre", recommendation:"Use stand-level planning with treatment and native replacement."},
    {id:"INV-PH-016", species:"phragmites", corridor:"US 301", district:"District 2", lat:39.101, lng:-75.826, priority:"Medium", status:"New detection", date:"2026-07-23", source:"Dash-cam screening", confidence:0.73, unit:"Wet swale stand", size:"Approx. 140 m corridor length", recommendation:"Field-confirm species and drainage context."},
    {id:"INV-TOH-027", species:"tree", corridor:"US 40", district:"District 6", lat:39.638, lng:-78.758, priority:"Low", status:"Monitoring", date:"2026-07-11", source:"GIS review", confidence:0.81, unit:"Scattered stems", size:"5 candidate stems", recommendation:"Monitor seed production and verify clonal spread."},
    {id:"INV-RB-013", species:"bamboo", corridor:"MD 650", district:"District 3", lat:39.061, lng:-77.009, priority:"Medium", status:"Field confirmed", date:"2026-05-30", source:"Field observation", confidence:1.0, unit:"Fence-line colony", size:"Approx. 40 m length", recommendation:"Coordinate containment and repeated follow-up treatment."}
  ],
  references: [
    {title:"Efficacy of herbicides and application methods for management of midstory Callery pear", authors:"Poole et al. (2026)", url:"https://doi.org/10.1017/inp.2025.10027", tags:["Callery pear","Control"]},
    {title:"Efficacy of five herbicide treatments for control of Pyrus calleryana", authors:"Vogt et al. (2020)", url:"https://doi.org/10.1017/inp.2020.36", tags:["Callery pear","Control"]},
    {title:"Callery Pear", authors:"Penn State Extension (Templeton et al., 2020)", url:"https://extension.psu.edu/callery-pear", tags:["Callery pear","Extension"]},
    {title:"Chemical Control of the Invasive Tree Ailanthus altissima", authors:"Soler & Izquierdo (2024)", url:"https://doi.org/10.3390/agriculture14111992", tags:["Tree-of-heaven","Review"]},
    {title:"Control of Ailanthus altissima Using Stem Herbicide Application Techniques", authors:"DiTomaso & Kyser (2007)", url:"https://doi.org/10.48044/jauf.2007.007", tags:["Tree-of-heaven","Control"]},
    {title:"Phragmites australis management in the United States: 40 years of methods and outcomes", authors:"Hazelton et al. (2014)", url:"https://doi.org/10.1093/aobpla/plu001", tags:["Phragmites","Review"]},
    {title:"Integrated Management of Common Reed along the Platte River", authors:"Rapp et al. (2012)", url:"https://doi.org/10.1614/WT-D-11-00119.1", tags:["Phragmites","Integrated control"]},
    {title:"Controlling Bamboo (Phyllostachys spp.) with Herbicides", authors:"Czarnota & Derr (2007)", url:"https://doi.org/10.1614/WT-05-187.1", tags:["Running bamboo","Control"]},
    {title:"Containing and Removing Running Bamboo", authors:"University of Maryland Extension (Talabac, 2026)", url:"https://extension.umd.edu/resource/containing-and-removing-bamboo", tags:["Running bamboo","Extension"]},
    {title:"Vegetation Control for Safety", authors:"Federal Highway Administration", url:"https://highways.dot.gov/safety/other/vegetation-control-safety", tags:["Roadside safety","Guidance"]}
  ]
};
