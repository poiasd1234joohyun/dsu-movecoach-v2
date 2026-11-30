#!/usr/bin/env bash
# 브라우저 시험 준비물을 tests/browser/.rig 에 내려받는다 (한 번만 실행).
# 필요한 것: node, npm, ffmpeg, curl / 인터넷: npm 저장소와 raw.githubusercontent.com
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p .rig/models .rig/media; cd .rig
# index.html 이 쓰는 것과 같은 버전의 자세 인식 라이브러리
VER=$(grep -o "MP_VERSION: '[0-9.]*'" ../../../index.html | grep -o "[0-9][0-9.]*" | head -1)
HAVE=$(node -p "try{require('./node_modules/@mediapipe/tasks-vision/package.json').version}catch(e){''}")
# jsqr 은 앱이 그린 QR이 제대로 읽히는지 확인하는 용도. (따로따로 설치하면 npm 이 앞서 깐 것을 지우므로 한 번에 설치한다)
if [ "$HAVE" != "$VER" ] || [ ! -f node_modules/jsqr/dist/jsQR.js ]; then npm install --silent --no-save --prefix . "@mediapipe/tasks-vision@$VER" jsqr@1.4.0; fi
if [ ! -s models/pose_landmarker_lite.task ]; then
  # 공식 모델. 구글 저장소에 못 닿는 환경에서는 같은 파일이 들어 있는 npm 패키지에서 꺼낸다
  curl -fsSL -m 60 -o models/pose_landmarker_lite.task https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task || {
    rm -f models/pose_landmarker_lite.task
    npm pack pose-landmarker-react-native@0.1.0 --silent >/dev/null
    tar xzf pose-landmarker-react-native-0.1.0.tgz package/android/src/main/assets/models/pose_landmarker_lite.task
    mv package/android/src/main/assets/models/pose_landmarker_lite.task models/; rm -rf package pose-landmarker-react-native-0.1.0.tgz
  }
fi
# 시험 영상: tensorflow/tfjs-models 저장소의 스쿼트 영상과 사진 (Apache-2.0). 묶음에는 넣지 않고 여기서 받는다
T=https://raw.githubusercontent.com/tensorflow/tfjs-models/master/pose-detection/test_data
[ -s media/src.mp4 ] || curl -fsSL -m 60 -o media/src.mp4 $T/pose_squats.mp4
[ -s media/pose.jpg ] || curl -fsSL -m 60 -o media/pose.jpg $T/pose.jpg
[ -s media/squat_cam.mjpeg ]  || ffmpeg -v error -y -i media/src.mp4 -vf "fps=25,scale=360:640" -q:v 4 -f mjpeg media/squat_cam.mjpeg                                   # 세로 카메라 대역
[ -s media/squat_land.mjpeg ] || ffmpeg -v error -y -i media/src.mp4 -vf "fps=25,scale=360:640,pad=1138:640:389:0:gray,scale=640:360" -q:v 4 -f mjpeg media/squat_land.mjpeg   # 가로 카메라 대역
[ -s media/squat_demo.mp4 ]   || ffmpeg -v error -y -i media/src.mp4 -vf "fps=25,scale=360:640" -c:v libx264 -pix_fmt yuv420p -an media/squat_demo.mp4               # 교수 시범 영상 대역
[ -s media/blank.mp4 ]        || ffmpeg -v error -y -f lavfi -i color=c=gray:s=360x640:d=2 -c:v libx264 -pix_fmt yuv420p media/blank.mp4                             # 사람이 없는 영상
echo "준비 완료: $(pwd)"
