import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {stickerFingerprint} from '../sticker-import.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const themes = {
  jewish: ['Nori','#6e89df','#f3de97','dove','star'],
  indian: ['Diya','#e95d49','#ffd36d','lantern','lotus'],
  ukrainian: ['Sonia','#f9c749','#78a9f3','bear','sun'],
  georgian: ['Gio','#e15b63','#f6ca9b','fox','grapes'],
  armenian: ['Nara','#c94963','#fdd18f','fox','seeds'],
  chinese: ['Bao','#df4a4d','#f7bf61','lantern','cloud'],
  japanese: ['Sora','#ee91b9','#ffdc8e','rabbit','blossom'],
  african: ['Baobab','#538f64','#eec477','sprout','leaf'],
  american: ['Scout','#52a2de','#fff4dc','bear','stripe'],
  british: ['Pip','#ad634b','#f7d4a1','fox','cup'],
  french: ['Rosé','#a887dc','#ffc4a7','rabbit','bow'],
  german: ['Fritz','#e58f45','#ffe0a2','fox','pretzel'],
  italian: ['Oliva','#62ad76','#ffe6aa','sprout','olive'],
  spanish: ['Sol','#f4a63d','#ffcc72','lion','sun'],
  humor: ['Bloop','#f87a96','#fbc3dc','blob','zigzag'],
  robots: ['Bit','#67b3ce','#e2fafd','robot','bolt'],
  business: ['Penny','#6e81bc','#c4dfff','robot','tie'],
  romance: ['Rue','#dc68a1','#ffe4e9','rabbit','heart'],
  travel: ['Milo','#53afac','#e4eed3','bird','compass'],
  space: ['Nova','#7461c8','#ddd8ff','alien','orbit'],
  science: ['Fizz','#54a795','#d4f6bd','flask','bubbles'],
};
const expressions = [
  ['hello','Hello','Привіт','Привет','open','smile','wave'],
  ['laugh','Laughing','Сміх','Смех','happy','laugh','laugh'],
  ['thanks','Thank you','Дякую','Спасибо','calm','smile','thanks'],
  ['love','In love','Закоханість','Влюблённость','heart','smile','love'],
  ['wow','Surprised','Здивування','Удивление','wide','o','spark'],
  ['sad','Feeling sad','Сум','Грусть','sad','frown','tear'],
  ['cheers','Congratulations','Вітаю','Поздравляю','happy','laugh','confetti'],
  ['joke','Just kidding','Жартую','Шучу','wink','tongue','wink'],
  ['party','Party time','Час святкувати','Время праздновать','wide','laugh','hat'],
  ['sleep','Sleepy','Сонливість','Сонливость','calm','o','sleep'],
  ['hmm','Thinking','Думаю','Думаю','side','flat','think'],
  ['oops','My mistake','Моя помилка','Моя ошибка','wide','teeth','sweat'],
  ['angry','Angry','Гнів','Гнев','angry','frown','steam'],
  ['hug','Sending a hug','Обіймаю','Обнимаю','calm','smile','hug'],
  ['cool','Feeling cool','На стилі','На стиле','cool','grin','spark'],
  ['cry','Crying','Плачу','Плачу','closed','cry','tears'],
  ['bravo','Applause','Оплески','Аплодисменты','happy','grin','clap'],
  ['yes','Yes','Так','Да','happy','smile','yes'],
  ['no','No','Ні','Нет','angry','flat','no'],
  ['please','Please','Будь ласка','Пожалуйста','pleading','frown','please'],
  ['shh','Keep it quiet','Тихенько','Тише','side','o','quiet'],
  ['relief','What a relief','Яке полегшення','Какое облегчение','calm','smile','breathe'],
  ['shy','Feeling shy','Соромлюся','Стесняюсь','down','smile','blush'],
  ['proud','Proud of you','Пишаюся тобою','Горжусь тобой','open','grin','medal'],
  ['goodnight','Good night','На добраніч','Спокойной ночи','calm','smile','moon'],
  ['morning','Good morning','Доброго ранку','Доброе утро','happy','smile','morning'],
  ['bye','Goodbye','Бувай','Пока','wink','smile','bye'],
  ['kiss','A kiss','Поцілунок','Поцелуй','wink','kiss','kiss'],
  ['hungry','Hungry','Хочу їсти','Хочу есть','pleading','o','hungry'],
  ['coffee','Coffee break','Перерва на каву','Перерыв на кофе','calm','smile','coffee'],
  ['music','Enjoying music','Слухаю музику','Слушаю музыку','happy','grin','music'],
  ['celebrate','Happy birthday','З днем народження','С днём рождения','wide','laugh','cake'],
  ['gift','A little gift','Подарунок','Подарок','open','smile','gift'],
  ['idea','I have an idea','Маю ідею','У меня идея','wide','grin','bulb'],
  ['work','On it','Працюю над цим','Уже работаю','focused','flat','work'],
  ['victory','We did it','Ми це зробили','Мы это сделали','happy','laugh','trophy'],
  ['facepalm','Facepalm','Рука до обличчя','Фейспалм','down','flat','facepalm'],
  ['sick','Feeling sick','Погано почуваюся','Плохо себя чувствую','sad','frown','sick'],
  ['cold','Freezing','Мерзну','Мёрзну','wide','teeth','cold'],
  ['phew','That was close','Ледь встигли','Чуть не опоздали','side','teeth','phew']
];

const ink = '#252340';
const path = (d,fill='none',stroke=ink,width=6) => `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`;
const circle = (cx,cy,r,fill,stroke='none',width=4) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
const oval = (cx,cy,rx,ry,fill,stroke='none',width=4) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
const heart = (x,y,color,k=1) => `<g transform="translate(${x} ${y}) scale(${k})">${path('M0 13C-4 7-18 1-18-9c0-10 13-12 18-3 5-9 18-7 18 3C18 1 4 7 0 13Z',color,'#752653',3)}</g>`;
const sparkle = (x,y,r,color) => path(`M${x} ${y-r}q4 ${r-4} ${r} ${r}q-${r-4} 4 -${r} ${r}q-4 -${r-4} -${r} -${r}q${r-4} -4 ${r} -${r}Z`,color,'#b8753d',2);

function motif(type) {
  const petal = (n,c)=>Array.from({length:n},(_,i)=>`<g transform="rotate(${i*360/n})">${oval(0,-10,5,10,c,ink,1.5)}</g>`).join('')+circle(0,0,5,'#ffcd62',ink,1.5);
  const icon = {
    star:path('M0-20 5-5 20-5 8 4 13 19 0 10-13 19-8 4-20-5-5-5Z','#ffe39b',ink,2),
    sun:petal(10,'#fab831'), blossom:petal(5,'#f783ac'), lotus:petal(7,'#ef92aa'),
    grapes:circle(-7,-5,6,'#a074e5',ink,1.5)+circle(6,-6,6,'#ba82df',ink,1.5)+circle(0,6,7,'#7758bc',ink,1.5)+path('M1-11 5-20','#62ac65',ink,2),
    seeds:circle(-6,-3,4,'#e8586d',ink,1)+circle(4,-5,4,'#e8586d',ink,1)+circle(-1,6,4,'#cf335e',ink,1),
    cloud:path('M-18 7q3-9 10-9q3-12 12-6q8-2 11 6q10 2 6 10Z','#fff4de',ink,2),
    leaf:path('M-14 12Q-4-18 17-14Q17 6-14 12M-14 12 11-10','#b0d576',ink,2),
    stripe:path('M-18-7H18V7H-18Z','#fff2de',ink,2)+path('M-15-3H14M-15 3H14','none','#e35f69',2),
    cup:path('M-15-7H12V4Q8 17-3 17Q-14 15-15 4ZM12-5Q27-7 22 4Q19 9 11 7','#ffe1a8',ink,2),
    bow:path('M-4-3-16-11-18 8-3 4 4 4 17 10 18-10 4-3Z','#ec82a4',ink,2)+circle(0,0,5,'#ea567e',ink,1),
    pretzel:path('M-12 10C-36-6-13-24 0 8C12-23 35-4 13 10Z','none','#a86a43',5),
    olive:oval(-6,5,9,6,'#93b668',ink,2)+oval(7,-5,9,6,'#b5c864',ink,2)+path('M-14 13 17-15','none',ink,2),
    zigzag:path('M-19 5-9-9 0 6 8-9 19 5','none','#f7c548',5),
    bolt:path('M3-19-14 3H-1L-6 19 14-4H1Z','#fae37c',ink,2),
    tie:path('M-7-15H7L4-8 9 8 0 17-9 8-4-8Z','#ffe6a3',ink,2),
    heart:heart(0,0,'#ea6490',0.8),
    compass:circle(0,0,16,'#fff2ad',ink,2)+path('M7-9 3 4-8 9-3-4Z','#de6485',ink,2),
    orbit:circle(0,0,11,'#b694f4',ink,2)+`<g transform="rotate(-22)">${oval(0,0,20,6,'none','#7656ba',3)}</g>`,
    bubbles:circle(-9,6,8,'#bbe982',ink,2)+circle(7,-3,6,'#d7f5ac',ink,2)+circle(-4,-11,4,'#d7f5ac',ink,1.5)
  };
  return icon[type];
}

function silhouette(kind,base,light) {
  const body = {
    rabbit:oval(100,53,16,42,base,ink)+oval(155,50,16,42,base,ink)+oval(101,52,7,24,light)+oval(156,50,7,24,light),
    fox:path('M62 115 52 37Q95 47 111 76H145Q167 47 204 36L192 118Z',base)+path('M68 65 91 80 75 97ZM186 65 163 80 176 97Z',light,'none'),
    bear:circle(74,91,25,base,ink,6)+circle(182,91,25,base,ink,6)+circle(74,91,10,light)+circle(182,91,10,light),
    dove:path('M124 87Q119 49 158 47Q143 63 142 89Z',light),
    lantern:path('M112 84V51H144V84Z',light)+path('M118 187V218M128 187V225M138 187V218','none',ink,4),
    sprout:path('M127 94Q121 66 114 52M124 70Q94 71 88 43Q117 41 124 70ZM124 66Q127 43 155 42Q155 66 124 66Z','#9bd66c',ink,4),
    lion:circle(128,127,84,base,ink,6)+[[-63,-36],[-37,-61],[0,-72],[35,-63],[64,-35],[-72,0],[73,0],[-54,50],[54,50],[0,69]].map(([x,y])=>circle(128+x,127+y,14,base)).join(''),
    blob:path('M53 142Q43 108 69 84Q84 65 110 74Q133 51 160 73Q193 71 201 103Q216 123 198 153Z',base),
    robot:path('M129 72V46','none',ink,6)+circle(129,41,10,light,ink,4)+path('M49 105H69V144H49ZM187 105H207V144H187Z',light,ink,4),
    bird:path('M84 87Q69 61 81 50Q90 60 102 61Q95 46 103 38Q130 47 140 78Z',base),
    alien:path('M93 87Q79 59 73 58M163 87Q177 59 184 58','none',ink,5)+circle(73,54,10,base,ink)+circle(184,54,10,base,ink),
    flask:path('M101 89V56H153V89L193 159Q204 180 176 191H81Q52 185 64 161Z',light,ink,6)+path('M97 53H157','none',ink,7)
  };
  const face = {
    fox:'M62 110Q76 74 127 75Q180 75 194 111L200 143Q175 171 128 189Q81 171 56 143Z',
    robot:'M67 94Q67 73 91 73H166Q189 73 189 95V157Q189 182 165 182H90Q67 182 67 157Z',
    alien:'M56 117Q57 71 128 71Q199 71 200 117Q202 155 159 181Q128 200 96 181Q54 155 56 117Z',
    flask:'M75 144Q98 128 127 139Q153 150 182 139L192 167Q196 184 172 186H84Q63 184 66 169Z',
    lantern:'M58 131Q58 76 128 76Q198 76 198 131Q198 183 128 183Q58 183 58 131Z',
  };
  const fill = kind==='lion' ? light : 'url(#body)';
  const detail = kind==='fox' ? path('M62 139Q95 139 107 158H149Q161 139 194 139Q167 169 128 186Q89 168 62 139Z',light,'none') :
    kind==='bird' ? path('M119 137 128 130 138 137 128 141Z','#f7b353',ink,2) :
    kind==='robot' ? path('M79 109Q79 90 96 90H160Q177 90 177 109V145Q177 161 160 161H96Q79 161 79 145Z',light,ink,2.5) :
    kind==='lantern' ? path('M99 83Q70 123 97 175M157 83Q186 123 159 175','none','#923a453c',4) : '';
  return body[kind] + path(face[kind] ?? 'M57 125Q57 73 128 73Q199 73 199 125Q199 182 128 191Q57 182 57 125Z',fill) + detail;
}

function eyes(type) {
  const set = (left,right)=>`<g transform="translate(101 120)">${left}</g><g transform="translate(155 120)">${right}</g>`;
  const arch=path('M-10 1Q0 -12 10 1','none',ink,5);
  const closed=path('M-10-2Q0 7 10-2','none',ink,5);
  const dot=oval(0,0,6,9,ink)+circle(2,-3,1.5,'#fff');
  const big=oval(0,0,10,12,'#fff7ee',ink,2.5)+circle(1,1,4.5,ink);
  const pair = {
    happy:[arch,arch], calm:[closed,closed], heart:[heart(0,1,'#ef567d',0.65),heart(0,1,'#ef567d',0.65)],
    wide:[big,big], open:[dot,dot], wink:[dot,arch],
    side:[oval(3,0,6,8,ink),oval(3,0,6,8,ink)],
    sad:[dot+path('M-11-9 8-15','none',ink,3),dot+path('M-8-15 11-9','none',ink,3)],
    angry:[dot+path('M-12-13 10-5','none',ink,5),dot+path('M-10-5 12-13','none',ink,5)],
    closed:[path('M-8-9 8 0-8 8','none',ink,4),path('M8-9-8 0 8 8','none',ink,4)],
    pleading:[big+circle(-3,-3,3,'#fff'),big+circle(-3,-3,3,'#fff')],
    down:[oval(-2,4,5,8,ink),oval(-2,4,5,8,ink)],
    focused:[dot+path('M-9-10H8','none',ink,4),dot+path('M-8-10H10','none',ink,4)]
  };
  if (type === 'cool') return path('M86 111H170L164 129H143L128 118 113 129H92Z',ink,ink,3)+path('M96 116H108M146 116H158','none','#c8d8f2',2);
  return set(...pair[type]);
}

function mouth(type) {
  return ({
    smile:path('M115 144Q128 158 142 144','none',ink,5),
    laugh:path('M112 141H144Q140 162 128 162Q116 162 112 141Z',ink)+oval(128,155,8,3,'#ea7195'),
    o:oval(128,150,8,11,ink), frown:path('M116 156Q128 144 141 156','none',ink,5),
    tongue:path('M114 143 144 141Q138 160 128 157Z',ink)+path('M126 151H139Q141 170 133 168Q123 167 126 151Z','#ed7ea0',ink,2),
    flat:path('M119 151H137','none',ink,5),
    teeth:path('M115 153Q115 145 124 145H134Q141 145 142 153Z','#fff5f0',ink,3),
    cry:path('M113 154Q128 133 143 154L138 162H119Z',ink)+oval(128,157,8,3,'#e2769b'),
    grin:path('M116 143Q128 148 145 140Q143 157 130 157Q122 157 116 143Z','#fff5f0',ink,3),
    kiss:path('M117 149H123Q134 141 134 148Q146 148 134 154Q130 164 123 154H117','#dd5e87',ink,3)
  })[type];
}

function gesture(type,light) {
  const drop=(x,y,s)=>path(`M${x} ${y-s}q${s*1.4} ${s*1.7} 0 ${s*2}q-${s*1.4} -${s*.3} 0 -${s*2}Z`,'#71d4ff','#4375af',2);
  const hand=(x,y,angle=0)=>`<g transform="translate(${x} ${y}) rotate(${angle})">${path('M-12 11q-7-9-4-14q3-5 7 0v-13q0-8 5-7q4 0 5 7v-5q1-6 5-4q4 2 3 8q1-4 5-3q3 1 3 6v15q0 12-11 15q-11 3-18-5Z',light,ink,3)}</g>`;
  return ({
    wave:hand(200,149,21)+path('M215 111q14 6 16 19M222 102q17 7 21 20','none','#b68442',3),
    laugh:drop(83,133,7)+drop(173,133,7)+sparkle(211,104,10,'#ffe478'),
    thanks:hand(117,177,-28)+hand(140,178,24)+sparkle(184,67,12,'#ffdf6a'),
    love:heart(209,77,'#ef749b',1)+heart(52,97,'#f68aad',0.7),
    spark:sparkle(209,77,16,'#ffe57c')+sparkle(42,112,10,'#ffe57c'),
    tear:drop(164,144,10),
    confetti:[['#ee719a',49,83],['#78b6e9',206,78],['#ffce70',222,121],['#a58ae4',33,143],['#f1a455',190,54]].map(([c,x,y],i)=>path(`M${x} ${y}l${i%2?9:-9} -8`,'none',c,5)).join('')+sparkle(52,142,10,'#ffe780'),
    wink:sparkle(208,100,12,'#ffe58e')+path('M205 137l13 4','none','#e69e52',4),
    hat:path('M145 90 180 39 201 101Z','#a981f1',ink,4)+path('M161 67 192 76M152 81 196 92','none','#f9db74',4)+circle(180,39,8,'#ed84ab',ink,2)+sparkle(213,83,10,'#ffe67e'),
    sleep:path('M199 84h15l-14 14h15M215 57h13l-12 12h13','none','#7155b3',4),
    think:hand(141,177,50)+circle(202,78,4,'#b98ce8')+circle(213,69,6,'#b98ce8')+circle(224,60,9,'#b98ce8'),
    sweat:drop(190,111,13),
    steam:path('M48 83q-13-11 0-19q14-10 2-18M205 91q14-10 2-19q-10-9 1-15','none','#e07f69',6),
    hug:hand(81,171,-57)+hand(175,171,55)+heart(130,192,'#ef749e',0.8),
    tears:drop(99,143,13)+drop(156,143,13)+drop(82,172,6)+drop(175,172,7),
    clap:hand(109,180,-33)+hand(150,179,38)+path('M75 190l-9 10M181 188l10 10','none','#b98250',3),
    yes:circle(199,155,24,'#aff1aa',ink,3)+path('M187 155l9 8 16-18','none','#386d58',5),
    no:circle(204,155,21,'#ffa4b3',ink,3)+path('M195 146l18 18m0-18l-18 18','none','#9a3654',4),
    please:hand(118,181,15)+hand(138,183,-16)+heart(189,87,'#f387a5',.72),
    quiet:hand(128,170,0)+path('M200 122l18-7m-18 17 18 5','none','#ae8fce',3),
    breathe:path('M135 156q68 25 76 4q8-11-5-13q-7-1-7 5m-23 19q31 12 42 0','none','#719eb6',4),
    blush:oval(80,141,14,6,'#ed6b9477')+oval(175,141,14,6,'#ed6b9477')+hand(101,174,54),
    medal:path('M178 152l-8 44 13-3 5 11 12-41m-9 4 11 35 7-11 13 1-15-39','#b68af7',ink,3)+circle(193,156,20,'#f7c15b',ink,3)+sparkle(193,155,9,'#fff0a9'),
    moon:path('M198 53q-7 30 23 33q-22 16-36-4q-9-18 13-29Z','#ffeb98',ink,3)+sparkle(218,57,7,'#ffe998'),
    morning:circle(203,76,15,'#ffce70',ink,3)+path('M203 52v-12m20 17 10-9m-3 28h11m-59-17-9-9','none','#e6a24c',4),
    bye:hand(64,145,-28)+path('M43 112q-15 6-12 18m7-26q-14 5-18 15','none','#b48744',3),
    kiss:heart(184,151,'#ec6891',.58)+heart(212,124,'#f587aa',.82),
    hungry:path('M185 169q10-8 22 0l6 15h-34Z','#f8b779',ink,3)+path('M177 179h37v12h-37Z','#8abe69',ink,3)+path('M176 187h38q-4 14-19 14q-14 0-19-14Z','#f5b074',ink,3),
    coffee:path('M161 163h46v20q-4 19-23 19q-21-1-23-20Zm47 2q18-5 20 5q1 17-23 17','#efd5a2',ink,3)+path('M175 154q-9-8 0-15m15 14q8-8 1-16','none','#c39366',3),
    music:path('M195 116V72l34-9v44m-34-22 34-9','none','#7155b3',5)+oval(187,119,11,7,'#795dba')+oval(220,110,11,7,'#795dba'),
    cake:path('M172 172h48v27h-48Z','#f3acaa',ink,3)+path('M172 178q7 11 13 0q6 11 12 0q6 11 12 0q7 10 11 0v-7h-48Z','#fff1ba',ink,2)+path('M194 171v-19','none',ink,4)+path('M194 153q-8-6 0-15q8 9 0 15Z','#f3be65',ink,2),
    gift:path('M170 160h48v38h-48Z','#e7a8ee',ink,3)+path('M191 159h8v40h-8Z','#fdde81',ink,2)+path('M195 158q-20-8-11-16q8-5 11 16Zm0 0q20-8 11-16q-8-5-11 16Z','#fdde81',ink,2),
    bulb:path('M203 105q0-9-9-17q-17-26 8-32q26 0 17 28q-8 13-7 21Z','#ffe576',ink,3)+path('M202 107h12m-12 6h12','none',ink,3)+sparkle(228,65,8,'#ffe588'),
    work:path('M72 165h112l-9 46H82Z','#a4c0ef',ink,4)+circle(128,189,7,'#fff3b6',ink,2),
    trophy:path('M171 155h42v14q0 16-18 19h-5q-19-3-19-19Zm0 4q-16-4-11 11q4 9 13 8m40-19q16-4 11 11q-4 9-13 8m-20 8v14h14m-14 0h-13','#ffcf60',ink,3),
    facepalm:hand(108,113,89)+path('M154 66l11-5m2 15 14-4','none','#bc8abe',4),
    sick:path('M112 137q16 6 33 0v23q-16 11-33 0Z','#c4e9e8',ink,3)+path('M107 142l-13-5m53 5 14-6','none',ink,2),
    cold:path('M184 88h52m-26-25v51m-19-44 38 37m-38 0 38-37','none','#6fb1e2',4)+drop(177,142,8),
    phew:drop(178,104,15)+path('M203 149q21 9 28-2m-19 15q13 4 22-4','none','#88a6bd',4)
  })[type];
}

function draw(theme, expression) {
  const [,base,light,body,accessory] = theme;
  const [, , , , eyeType, mouthType, action] = expression;
  const angle = ({wink:-7,think:6,sleep:-8,confetti:6,steam:-4,wave:5,tear:-6})[action] ?? 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 256 256">
  <defs><linearGradient id="body" x2=".9" y2="1"><stop stop-color="${light}"/><stop offset="1" stop-color="${base}"/></linearGradient></defs>
  <g transform="rotate(${angle} 128 129)">
    ${silhouette(body,base,light)}
    ${oval(80,141,9,5,'#e9819a75')}${oval(176,141,9,5,'#e9819a75')}
    ${eyes(eyeType)}${mouth(mouthType)}
    <g transform="translate(129 93) scale(.62)">${motif(accessory)}</g>
    ${gesture(action,light)}
  </g></svg>`;
}

const catalogPath = join(root,'catalog.json');
const catalog = JSON.parse(await readFile(catalogPath,'utf8'));
const artwork = join(root,'artwork','characters');
const previews = join(root,'assets','previews');
await mkdir(artwork,{recursive:true});
await mkdir(previews,{recursive:true});
catalog.items = catalog.items.filter(item=>!item.id.startsWith('moji-character-'));
catalog.fingerprints = Object.fromEntries(
  Object.entries(catalog.fingerprints ?? {}).filter(([id]) => !id.startsWith('moji-character-')),
);
for (const collection of catalog.collections) {
  if (!Object.hasOwn(themes,collection.id)) continue;
  const theme = themes[collection.id];
  for (const [index,expression] of expressions.entries()) {
    const [kind,en,uk,ru] = expression;
    const id = `moji-character-${collection.id}-${kind}`;
    const svg = draw(theme,expression);
    await writeFile(join(artwork,id+'.svg'),svg);
    const png = await sharp(Buffer.from(svg)).png().toBuffer();
    await writeFile(join(root,'assets',id+'.png'),png);
    catalog.fingerprints[id]=await stickerFingerprint(png,true);
    await sharp(Buffer.from(svg)).resize(128).webp({quality:82}).toFile(join(previews,id+'.webp'));
    const names = {en:`${theme[0]} · ${en}`,uk:`${theme[0]} · ${uk}`,ru:`${theme[0]} · ${ru}`};
    catalog.items.push({id,name:names.en,names,category:collection.id,premium:(index>=10&&index<17)||index>=30,source:'MojiGlobe original character',preview:`/preview/${id}.webp`});
  }
}
await writeFile(catalogPath,JSON.stringify(catalog,null,2)+'\n');
console.log(`${catalog.items.length} stickers across ${catalog.collections.length} collections`);
