import { CSV_HEADER, parseScheduleCsv } from "./csv_handler.js";

const EXAMPLES = [
  {
    title: "직장인", description: "출퇴근과 저녁 운동이 있는 평일", plans: { 직장인: `
매일,23:30,07:00,수면,#8797BC,false
평일,07:00,08:00,아침 준비,#DEC28B,true
평일,08:00,09:00,출근,#92B4C0,true
평일,09:00,12:00,오전 업무,#87B59A,false
평일,12:00,13:00,점심 식사,#C9A68B,true
평일,13:00,18:00,오후 업무,#87B59A,false
평일,18:00,19:00,퇴근,#92B4C0,true
매일,19:00,20:00,저녁 식사,#C9A68B,false
MON|WED|FRI,20:30,21:30,운동,#DF9376,true
SAT,10:00,12:00,집안일,#B0C3CE,true
매일,22:30,23:30,쉬면서 잘 준비,#A09BC7,true` },
  },
  {
    title: "학생", description: "학교 수업과 방과 후 공부", plans: { 학생: `
매일,23:00,07:00,수면,#8797BC,false
평일,07:00,08:00,등교 준비,#DEC28B,true
평일,08:00,08:30,등교,#92B4C0,true
평일,08:30,12:10,오전 수업,#87B59A,false
평일,12:10,13:10,점심 식사,#C9A68B,false
평일,13:10,16:00,오후 수업,#87B59A,false
평일,16:00,16:30,하교,#92B4C0,false
평일,17:00,19:00,학원·자습,#A09BC7,true
매일,19:00,20:00,저녁 식사,#C9A68B,false
평일,20:00,22:00,숙제와 복습,#DF9376,true
주말,10:00,12:00,밀린 공부,#DF9376,true
매일,22:30,23:00,잘 준비,#D6A6B3,true` },
  },
  {
    title: "방학", description: "공부와 놀이를 나눈 방학 계획표", plans: { 방학: `
매일,22:30,08:00,수면,#8797BC,false
매일,08:00,09:00,아침 식사와 씻기,#DEC28B,true
평일,09:00,11:00,방학 공부,#87B59A,true
매일,11:00,12:00,독서,#A8C8A4,true
매일,12:00,13:00,점심 식사,#C9A68B,false
매일,13:00,15:00,놀이 시간,#A09BC7,true
매일,15:30,16:30,바깥 활동,#DF9376,true
평일,17:00,18:00,숙제,#87B59A,true
매일,18:30,19:30,저녁 식사,#C9A68B,false
매일,20:00,21:00,가족 시간,#D6A6B3,false
매일,22:00,22:30,잘 준비,#92B4C0,true` },
  },
  {
    title: "교대근무", description: "주간조와 야간조 시간표 두 개", plans: {
      "주간 근무": `
매일,22:00,05:30,수면,#8797BC,false
평일,05:30,06:30,출근 준비,#DEC28B,true
평일,07:00,15:00,주간 근무,#87B59A,true
평일,16:00,17:00,운동,#DF9376,true
매일,18:00,19:00,저녁 식사,#C9A68B,false
매일,21:00,22:00,잘 준비,#A09BC7,true`,
      "야간 근무": `
평일,23:00,07:00,야간 근무,#87B59A,true
TUE|WED|THU|FRI|SAT,08:00,15:00,수면,#8797BC,false
매일,15:30,16:30,식사,#C9A68B,false
평일,17:00,18:00,운동,#DF9376,true
평일,19:30,21:00,쪽잠,#A09BC7,true
평일,21:30,22:30,출근 준비,#DEC28B,true`,
    },
  },
];

export const examples = EXAMPLES.map(({ title, description, plans }) => ({
  title, description,
  plans: Object.entries(plans).map(([name, rows]) => ({ name, ...parseScheduleCsv(`${CSV_HEADER}${rows}`) })),
}));
