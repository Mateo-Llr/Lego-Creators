// Catalogue des personnages complets. Les noms de fichiers correspondent aux pièces LDraw.
// Les pièces non présentes dans le dossier assets correspondant afficheront simplement un aperçu indisponible.
window.BRICKWORLD_PRESET_PARTS={
  heads:[
    {file:'19729p02.dat',name:'Steve (Minecraft)',directory:'heads',customHead:false,library:'official'},
    {file:'12607p01.dat',name:'Leonardo',directory:'',customHead:false,library:'official'},
    {file:'12607p03.dat',name:'Michelangelo',directory:'',customHead:false,library:'official'},
    {file:'12607.dat',name:'Tête tortue standard',directory:'heads',customHead:false,library:'official'}
  ],
  torsos:[
    {file:'76382pta.dat',name:'Torse tortue Leonardo',directory:'body',library:'official'},
    {file:'76382ptb.dat',name:'Torse tortue Michelangelo',directory:'body',library:'official'},
    {file:'76382ptc.dat',name:'Torse tortue Raphael',directory:'body',library:'official'},
    {file:'76382ptd.dat',name:'Torse tortue variante D',directory:'body',library:'official'}
  ],
  legs:[{file:'73200bpx7.dat',name:'Jambes tortue (motif)',directory:'legs',library:'official'}]
};
// Chaque préréglage définit les pièces ET toutes les couleurs :
//   skin    : peau (tête + mains)
//   torso   : couleur de base du torse (les motifs imprimés gardent leurs propres couleurs)
//   sleeves : manches
//   legs    : jambes (couleur de base)
// Les couleurs doivent appartenir à la palette PAL de core.js (sinon la plus proche est utilisée).
const TURTLE_GREEN=0x58AB41;   // Bright Green
window.BRICKWORLD_PRESETS=[
  {name:'Steve',subtitle:'Minecraft',head:'19729p02.dat',torso:'76382px6.dat',legs:'73200b.dat',
    skin:0xD7BA8C,colors:{torso:0x008F9B,sleeves:0x008F9B,legs:0x1E5AA8}},
  {name:'Leonardo',subtitle:'Tortue ninja',neck:'12609.dat',head:'12607p01.dat',torso:'76382pta.dat',legs:'73200bpx7.dat',
    skin:TURTLE_GREEN,colors:{torso:TURTLE_GREEN,sleeves:TURTLE_GREEN,legs:TURTLE_GREEN}},
  {name:'Michelangelo',subtitle:'Tortue ninja',neck:'12609.dat',head:'12607p03.dat',torso:'76382ptb.dat',legs:'73200bpx7.dat',
    skin:TURTLE_GREEN,colors:{torso:TURTLE_GREEN,sleeves:TURTLE_GREEN,legs:TURTLE_GREEN}},
  {name:'Raphael',subtitle:'Tortue ninja',neck:'12609.dat',head:'12607p02.dat',torso:'76382ptc.dat',legs:'73200bpx7.dat',
    skin:TURTLE_GREEN,colors:{torso:TURTLE_GREEN,sleeves:TURTLE_GREEN,legs:TURTLE_GREEN}},
  {name:'Donatello',subtitle:'Tortue ninja',neck:'12609.dat',head:'12607p04.dat',torso:'76382ptd.dat',legs:'73200bpx7.dat',
    skin:TURTLE_GREEN,colors:{torso:TURTLE_GREEN,sleeves:TURTLE_GREEN,legs:TURTLE_GREEN}}
];
