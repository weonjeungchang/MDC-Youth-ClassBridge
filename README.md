# MDC-Youth-ClassBridge

중등2부 2학년 합반 관리 시스템입니다.

불참 교사의 반을 같은 그룹 교사가 순번대로 맡고, 순번과 이력을 함께 확인하는 웹앱입니다.
규칙과 설계는 [명세서](docs/church-class-manager-spec.md)를 참고하세요.

- 웹앱: https://weonjeungchang.github.io/MDC-Youth-ClassBridge/
- 저장소(공개): https://github.com/weonjeungchang/MDC-Youth-ClassBridge

비밀번호가 없어 주소를 아는 사람은 누구나 일정을 바꿀 수 있습니다. 웹앱 주소는 교사끼리만 공유하세요.

## 교사 사용법

1. **불참 등록**에서 주일과 불참 교사를 고릅니다.
2. 추천된 담당 교사를 확인하고 등록합니다. 담당자는 바꿀 수 있습니다.
3. 합반 당일 12시 30분이 지나면 자동으로 완료되고 다음 순번으로 넘어갑니다.

화면 예시는 [안내 이미지](docs/screenshots/)에 있습니다.

## 관리자 사용법

관리자 계정으로 데이터 시트를 열면 상단에 **합반 관리** 메뉴가 나타납니다.

| 메뉴 | 용도 |
|---|---|
| 초기화 (처음 한 번) | 시트와 교사 7명을 만듭니다. 다시 실행해도 기존 데이터를 지우지 않습니다. |
| 선택한 합반 정정 | MERGES 시트에서 행을 선택하고 실행합니다. 담당자를 바꾸거나 취소하면 순번을 다시 계산합니다. |
| 정합성 검사 | 저장이 중간에 끊겼을 때 순번과 누락된 이력을 복구합니다. |

- 교사 이름은 TEACHERS 시트의 `name`에서 바꿀 수 있습니다. 그 밖의 값과 다른 시트는 직접 수정하지 마세요.
- 시트를 다른 사람과 공유하지 마세요. 편집 권한이 있으면 관리자 메뉴를 쓸 수 있습니다.
- 백업: 시트에서 **파일 > 사본 만들기**를 실행합니다. 이전 상태는 **파일 > 버전 기록**에서 확인할 수 있습니다.

## 구조

- `index.html`: 화면. GitHub Pages로 공개됩니다.
- `src/`: 서버. Google Apps Script에서 실행되고 데이터를 시트에 저장합니다.
- `tests/`: 배정 규칙, 서버 API, 화면 추천 테스트
- `docs/`: 명세서와 안내 이미지(예시 데이터로 만든 화면)

## 개발

테스트에는 Node.js만 필요합니다.

```sh
node --test tests/*.test.js
```

작업은 `develop` 브랜치에서 합니다. 앱은 원격 `main` 브랜치의 내용으로 열리므로 `develop`에만 푸시하면 반영되지 않습니다.

```sh
git commit -am "변경 내용"
git push
```

화면(`index.html`)을 앱에 반영하려면 GitHub에서 `develop` → `main` Pull Request를 합치거나 아래 명령을 실행합니다. 1~2분 안에 반영됩니다. 원격 `main`은 지우지 마세요.

```sh
git push origin develop:main
```

`.env`, `.clasp.json`, `*.local.md`(시트 주소)는 Git에서 제외됩니다.

서버(`src/`)를 고친 뒤에는 같은 배포를 업데이트합니다. `create-deployment`를 쓰면 서버 주소가 새로 생겨 화면의 `API_URL`도 바꿔야 합니다.

```powershell
clasp push
clasp update-deployment <배포 ID> --description "변경 내용"
```

배포 ID는 화면의 `API_URL`에서 `/s/`와 `/exec` 사이에 있는 값입니다. clasp는 PowerShell에서 실행하세요. Git Bash에서는 드라이브 문자의 대소문자 차이로 `Content directory is a symlink` 오류가 날 수 있습니다.
