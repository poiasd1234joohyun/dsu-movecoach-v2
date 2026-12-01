// DSU 무브코치 설정 — 이 파일만 고치면 됩니다. (index.html 을 새로 올려도 이 설정은 그대로 남습니다)
window.MC_CONFIG = {
  // 구글 시트 연결(README 2단계)에서 받은 웹 앱 주소를 따옴표 안에 붙여 넣으세요.
  // 예: 'https://script.google.com/macros/s/AKfy.../exec'
  // 비워 두면 교정과 횟수 세기는 그대로 되지만, 결과가 학생 폰에만 남습니다.
  SERVER_URL: 'https://script.google.com/macros/s/AKfycbyhgqC3a-EWceKvGoF5e4lTbInwLfba-PzTUAjzvkhDdya4AOprKlzCtHoJgcbh6gBVHQ/exec',

  // 심사위원용 안내에 나오는 예시 영상. file 은 저장소에 함께 올린 파일 이름입니다.
  SAMPLES: [
    { title: '스쿼트, 옆에서 찍은 영상', file: 'sample1.mp4', name: '스쿼트', note: '모범으로 올리기 좋습니다. 5번 반복, 11초' },
    { title: '스쿼트, 앞에서 찍은 영상', file: 'sample2.mp4', name: '스쿼트', note: '같은 동작을 다른 방향에서 찍었습니다. 학생 역할 영상으로 쓰기 좋습니다' },
  ],

  // 사용법 화면에 나오는 영상. 직접 찍은 영상을 저장소에 올리고 파일 이름을 적거나, 유튜브 주소를 적으세요.
  // 예: { title: '교수용: 모범 올리고 링크 만들기', src: 'tutorial.mp4' },
  //     { title: '학생용: 링크 열고 따라 하기', src: 'https://youtu.be/XXXXXXXXXXX' },
  // 비워 두어도, 저장소에 tutorial.mp4 라는 파일을 올리면 자동으로 나옵니다.
  TUTORIALS: [],
};
