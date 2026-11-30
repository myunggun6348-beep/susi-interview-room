// 실행: NODE_PATH에 Playwright 설치 경로를 지정하고 node --test tests/mock-interview.test.js
const {test, before, after} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {chromium} = require("playwright");

let browser;
const base = "http://interview.test/";
before(async () => {
  browser = await chromium.launch({headless:true, channel:process.env.TEST_BROWSER_CHANNEL || "chrome"});
});
after(async () => {
  await browser?.close();
});

async function open(t, ai = false){
  const context = await browser.newContext({viewport:{width:1100, height:900}});
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, [], "화면 JavaScript 오류 없음"));
  await page.route("https://**/*", route => route.abort());
  // HTML을 메모리에서 응답하므로 외부 서버나 네트워크 연결이 필요하지 않다.
  await page.route(base+"**", route => route.fulfill({contentType:"text/html; charset=utf-8", body:fs.readFileSync(path.join(__dirname, "..", "index.html"))}));
  await page.addInitScript(({ai}) => {
    const sheet = {sections:[{area:"전공적합성", questions:[
      {q:"자료를 분석한 과정을 설명해 보세요.", evidence:"경제 자료를 분석함", keywords:["분석"],
        skeleton:"결론 → 자료 → 해석", baseline:"분석한 자료와 방법을 설명한다.", tails:["자료의 한계는 무엇인가요?"]},
      {q:"후속 탐구 계획은 무엇인가요?", keywords:[], tails:[]}
    ]}]};
    const app = (id, univ) => ({id, univ, dept:"경제학과", track:"학생부종합", chat:[], sheet, check:[]});
    if (!localStorage.getItem("interview-room-v1")) localStorage.setItem("interview-room-v1", JSON.stringify([
      {id:"test", name:"테스트 학생", rec:{"3":{setuk:"경제 자료를 분석함", chang:"", haeng:""}}, apps:[app("a1", "첫 대학"),app("a2", "다른 대학")]}
    ]));
    window.testSpeech = {spoken:[], instances:[]};
    Object.defineProperty(window, "speechSynthesis", {value:{cancel(){}, getVoices(){ return []; }, speak(u){ testSpeech.spoken.push(u.text); }}});
    window.SpeechRecognition = class {
      constructor(){ testSpeech.instances.push(this); }
      start(){}
      abort(){ this.aborted = true; }
    };
    if (ai){
      window.testAI = {calls:[], fail:false, hold:false};
      const sample = async (turns, opts) => {
        testAI.calls.push(structuredClone(turns));
        if (testAI.fail){ testAI.fail = false; throw {code:"rate_limited"}; }
        if (testAI.hold) return new Promise((resolve, reject) => {
          testAI.resolve = resolve;
          opts.signal.addEventListener("abort", () => reject({code:"cancelled"}), {once:true});
        });
        return {text:"자료를 분석한 과정을 설명해 보세요. [Q:전공적합성]"};
      };
      window.claude = {use:async n => n === "sample" ? sample : null};
    }
  }, {ai});
  await page.goto(base);
  await page.getByRole("tab", {name:"모의면접", exact:true}).click();
  await page.locator(ai ? "#m-send" : "#p-input").waitFor();
  return page;
}

test("초안은 마이크·읽기 설정·지원 전환·새로고침 후에도 보존된다", async t => {
  const p = await open(t);
  await p.locator("#p-input").fill("작성 중인 분석 답변");
  await p.getByRole("button", {name:"말로 답하기", exact:true}).click();
  assert.equal(await p.locator("#p-input").inputValue(), "작성 중인 분석 답변");
  await p.evaluate(() => {
    const r = testSpeech.instances.at(-1);
    r.onresult({resultIndex:0, results:[Object.assign([{transcript:"음성으로 추가"}], {isFinal:true})]});
  });
  await p.getByRole("button", {name:"받아쓰기 멈추기", exact:true}).click();
  await p.getByRole("button", {name:"자동 읽기 끄기", exact:true}).click();
  const draft = "작성 중인 분석 답변 음성으로 추가";
  assert.equal(await p.locator("#p-input").inputValue(), draft);
  await p.getByRole("button", {name:/다른 대학 경제학과/}).click();
  assert.equal(await p.locator("#p-input").inputValue(), "");
  assert.equal(await p.evaluate(() => askedAt), null);
  await p.getByRole("button", {name:/첫 대학 경제학과/}).click();
  assert.equal(await p.locator("#p-input").inputValue(), draft);
  await p.reload();
  await p.getByRole("tab", {name:"모의면접", exact:true}).click();
  assert.equal(await p.locator("#p-input").inputValue(), draft);
});

test("기본 질문 → 꼬리질문 → 다시 답하기 → 결과에서 최신 답변을 확인한다", async t => {
  const p = await open(t);
  await p.locator("#p-input").fill("분석한 경제 자료를 설명했습니다.");
  await p.getByRole("button", {name:"답변 제출", exact:true}).click();
  await p.getByRole("button", {name:"꼬리질문 답하기 →", exact:true}).click();
  assert.match(await p.locator("#detail").innerText(), /자료의 한계는 무엇인가요/);
  await p.locator("#p-input").fill("분석 자료의 표본이 작았습니다.");
  await p.locator("#p-input").press("Control+Enter");
  await p.getByRole("button", {name:"다시 답하기", exact:true}).click();
  await p.locator("#p-input").fill("분석 자료의 표본이 작아 다른 기간의 자료도 비교하겠습니다.");
  await p.getByRole("button", {name:"답변 제출", exact:true}).click();
  await p.getByRole("button", {name:"다음 질문 →", exact:true}).click();
  await p.getByRole("button", {name:"이 질문 건너뛰기", exact:true}).click();
  const result = await p.locator("#detail").innerText();
  assert.match(result, /기본 질문 답변 1개 · 꼬리질문 답변 1개 · 건너뛴 기본 질문 1개/);
  assert.equal(await p.evaluate(() => students[0].apps[0].practice.log[0].tail.attempts[0].a), "분석 자료의 표본이 작았습니다.");
});

test("읽기·대기 시간은 답변 시간에 포함하지 않고 입력 시 측정한다", async t => {
  const p = await open(t);
  await p.clock.install();
  await p.clock.fastForward(10000);
  assert.equal(await p.evaluate(() => askedAt), null);
  await p.getByRole("button", {name:"답변 시작", exact:true}).click();
  await p.clock.fastForward(61000);
  await p.locator("#p-input").fill("분석 과정을 설명합니다.");
  await p.getByRole("button", {name:"답변 제출", exact:true}).click();
  assert.equal(await p.evaluate(() => students[0].apps[0].practice.log[0].secs), 61);
  assert.match(await p.locator("#detail").innerText(), /입력·생각 시간을 포함한 경과 61초/);
  assert.doesNotMatch(await p.locator("#detail").innerText(), /답변을 시작하기까지/);
});

test("음성 인식 오류 뒤 초안이 남고 늦게 온 인식 결과는 다음 질문에 들어가지 않는다", async t => {
  const p = await open(t);
  await p.locator("#p-input").fill("저장할 분석 답변");
  await p.getByRole("button", {name:"말로 답하기", exact:true}).click();
  await p.evaluate(() => {
    window.oldSpeechResult = testSpeech.instances.at(-1).onresult;
    testSpeech.instances.at(-1).onerror({error:"network"});
  });
  assert.equal(await p.locator("#p-input").inputValue(), "저장할 분석 답변");
  assert.match(await p.locator("#detail").innerText(), /음성 인식 서비스에 연결하지 못했습니다/);
  await p.getByRole("button", {name:"이 질문 건너뛰기", exact:true}).click();
  await p.evaluate(() => oldSpeechResult({resultIndex:0, results:[Object.assign([{transcript:"늦은 결과"}], {isFinal:true})]}));
  assert.equal(await p.locator("#p-input").inputValue(), "");
});

test("AI 응답 실패 뒤 재시도해도 학생 답변을 중복 저장하지 않는다", async t => {
  const p = await open(t, true);
  await p.getByRole("button", {name:"면접 시작", exact:true}).click();
  await p.locator("#m-input:not([disabled])").waitFor();
  await p.locator("#m-input").fill("분석한 활동을 설명합니다.");
  await p.getByRole("button", {name:"말로 답하기", exact:true}).click();
  assert.equal(await p.locator("#m-input").inputValue(), "분석한 활동을 설명합니다.");
  await p.evaluate(() => { testAI.fail = true; });
  await p.getByRole("button", {name:"답변 보내기", exact:true}).click();
  await p.getByRole("button", {name:"응답 다시 받기", exact:true}).waitFor();
  assert.match(await p.locator("#m-status").innerText(), /사용량 한도/);
  await p.getByRole("button", {name:"응답 다시 받기", exact:true}).click();
  await p.locator("#m-input:not([disabled])").waitFor();
  assert.equal(await p.evaluate(() => students[0].apps[0].chat.filter(x => x.role === "user").length), 1);
  assert.equal(await p.evaluate(() => testAI.calls.length), 3);
});

test("AI 응답 중 중복 요청을 막고, 지원 전환 시 응답과 음성을 중단한다", async t => {
  const p = await open(t, true);
  await p.evaluate(() => { testAI.hold = true; });
  await p.getByRole("button", {name:"면접 시작", exact:true}).click();
  await p.waitForFunction(() => testAI.calls.length === 1);
  assert.equal(await p.locator("#m-send").isDisabled(), true);
  await p.evaluate(() => { const s = view(students[0], students[0].apps[0]); void sendMock(s, ""); });
  assert.equal(await p.evaluate(() => testAI.calls.length), 1);
  await p.getByRole("button", {name:/다른 대학 경제학과/}).click();
  await p.waitForFunction(() => mockPending === null);
  assert.deepEqual(await p.evaluate(() => students[0].apps.map(a => a.chat.length)), [0,0]);
  assert.equal(await p.locator("#m-send").innerText(), "면접 시작");
});

test("키워드가 없거나 불일치해도 학생부 근거 부재로 단정하지 않는다", async t => {
  const p = await open(t);
  const notes = await p.evaluate(() => ({
    missing:answerNotes({keywords:[]}, "답변입니다.", null),
    mismatch:answerNotes({keywords:["통계"]}, "자료의 평균을 구했습니다.", 100)
  }));
  assert.match(JSON.stringify(notes.missing), /비교할 키워드가 없습니다/);
  assert.match(JSON.stringify(notes.mismatch), /다른 표현으로 근거 활동을 설명했는지/);
  assert.doesNotMatch(JSON.stringify(notes), /학생부 근거가 보이지 않습니다|말하면 40~60초|답변을 시작하기까지/);
});

test("모든 질문을 건너뛰어도 결과가 열리고, 음성 미지원 환경에서 글로 답할 수 있다", async t => {
  const p = await open(t);
  await p.setViewportSize({width:390, height:844});
  await p.evaluate(() => { window.SpeechRecognition = undefined; window.webkitSpeechRecognition = undefined; render(); });
  assert.match(await p.locator("#detail").innerText(), /받아쓰기를 지원하지 않습니다/);
  assert.equal(await p.locator("#p-input").isEnabled(), true);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  if (process.env.TEST_SCREENSHOT) await p.screenshot({path:process.env.TEST_SCREENSHOT, fullPage:true});
  await p.getByRole("button", {name:"이 질문 건너뛰기", exact:true}).click();
  await p.getByRole("button", {name:"이 질문 건너뛰기", exact:true}).click();
  assert.match(await p.locator("#detail").innerText(), /제출한 답변이 없습니다. 건너뛴 기본 질문 2개/);
});

test("회차에 기본·꼬리 답변과 교사 기록을 보관하고 새로고침 뒤 수정할 수 있다", async t => {
  const p = await open(t);
  await p.locator("#p-input").fill("분석 자료의 평균을 계산했습니다.");
  await p.getByRole("button", {name:"답변 제출", exact:true}).click();
  await p.getByRole("button", {name:"꼬리질문 답하기 →", exact:true}).click();
  await p.locator("#p-input").fill("분석 표본이 작은 한계가 있습니다.");
  await p.getByRole("button", {name:"답변 제출", exact:true}).click();
  await p.getByText("이번 회차 교사 기록 (자동 저장)", {exact:true}).click();
  await p.getByLabel("잘한 점", {exact:true}).fill("자료와 방법을 구체적으로 설명함");
  await p.getByLabel("보완점", {exact:true}).fill("표본의 한계를 더 설명하기");
  await p.getByLabel("다음 과제", {exact:true}).fill("비교할 자료를 하나 더 찾기");
  await p.getByLabel("활동 근거", {exact:true}).selectOption("확인됨");
  await p.getByRole("button", {name:"회차 저장하고 새로 시작", exact:true}).click();
  await p.locator("#round-select").waitFor();
  const round = await p.evaluate(() => students[0].apps[0].mockHistory[0]);
  assert.equal(round.number, 1);
  assert.equal(round.answers[1].kind, "tail");
  assert.equal(round.answers[1].parentQ, round.answers[0].q);
  assert.equal(round.teacher.criteria["활동 근거"], "확인됨");
  assert.equal(await p.evaluate(() => students[0].apps[0].practice), null);
  await p.getByLabel("다음 과제", {exact:true}).fill("자료를 비교한 뒤 결론을 한 문장으로 말하기");
  await p.reload();
  await p.getByRole("tab", {name:"모의면접", exact:true}).click();
  await p.getByRole("button", {name:"회차 기록·비교 (1)", exact:true}).click();
  assert.equal(await p.getByLabel("다음 과제", {exact:true}).inputValue(), "자료를 비교한 뒤 결론을 한 문장으로 말하기");
  assert.equal(await p.getByLabel("활동 근거", {exact:true}).inputValue(), "확인됨");
  await p.getByRole("button", {name:"연습 계속하기", exact:true}).click();
  assert.equal(await p.locator("#p-input").inputValue(), "");
  await p.getByText("이번 회차 교사 기록 (자동 저장)", {exact:true}).click();
  assert.equal(await p.getByLabel("잘한 점", {exact:true}).inputValue(), "");
});

test("두 회차에서 같은 질문의 답변을 비교하고 수정된 질문은 별도로 표시한다", async t => {
  const p = await open(t);
  for (const answer of ["첫 번째 분석 답변", "두 번째 분석 답변"]){
    await p.locator("#p-input").fill(answer);
    await p.getByRole("button", {name:"답변 제출", exact:true}).click();
    await p.getByRole("button", {name:"회차 저장하고 새로 시작", exact:true}).click();
    if (answer.startsWith("첫")) await p.getByRole("button", {name:"연습 계속하기", exact:true}).click();
  }
  let text = await p.locator("#detail").innerText();
  assert.match(text, /같은 질문 문구 1개/);
  assert.match(text, /첫 번째 분석 답변/);
  assert.match(text, /두 번째 분석 답변/);
  const options = await p.locator("#round-left option").evaluateAll(nodes => nodes.map(n => n.value));
  await p.locator("#round-left").selectOption(options[0]);
  assert.match(await p.locator("#detail").innerText(), /서로 다른 두 회차를 선택해 주세요/);
  await p.locator("#round-left").selectOption(options[1]);
  await p.evaluate(() => { students[0].apps[0].mockHistory[1].answers[0].q = "다른 질문입니다."; render(); });
  text = await p.locator("#detail").innerText();
  assert.match(text, /같은 질문 문구 0개/);
  assert.match(text, /이 회차에는 같은 문구의 질문이 없습니다/);
  await p.setViewportSize({width:390, height:844});
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (process.env.TEST_ROUND_SCREENSHOT) await p.screenshot({path:process.env.TEST_ROUND_SCREENSHOT, fullPage:true});
});

test("미제출 초안도 보관하고 지원 대학과 학생 사이에 회차가 섞이지 않는다", async t => {
  const p = await open(t);
  await p.locator("#p-input").fill("미완성 초안입니다.");
  await p.getByRole("button", {name:"회차 저장하고 새로 시작", exact:true}).click();
  assert.equal(await p.evaluate(() => students[0].apps[0].mockHistory[0].draft.text), "미완성 초안입니다.");
  await p.getByRole("button", {name:/다른 대학 경제학과/}).click();
  await p.getByRole("button", {name:"회차 기록·비교 (0)", exact:true}).click();
  assert.match(await p.locator("#detail").innerText(), /아직 저장한 회차가 없습니다/);
  await p.getByRole("button", {name:"학생 추가", exact:false}).click();
  await p.getByRole("tab", {name:"모의면접", exact:true}).click();
  await p.getByRole("button", {name:"회차 기록·비교 (0)", exact:true}).click();
  assert.match(await p.locator("#detail").innerText(), /아직 저장한 회차가 없습니다/);
});

test("AI 회차의 대화와 피드백을 보존하고 새 회차는 빈 대화에서 시작한다", async t => {
  const p = await open(t, true);
  await p.getByRole("button", {name:"면접 시작", exact:true}).click();
  await p.locator("#m-input:not([disabled])").waitFor();
  await p.locator("#m-input").fill("분석한 활동을 설명합니다.");
  await p.getByRole("button", {name:"답변 보내기", exact:true}).click();
  await p.locator("#m-input:not([disabled])").waitFor();
  await p.evaluate(() => { students[0].apps[0].chat.at(-1).content = "[피드백] 근거를 설명했습니다. 다음 탐구는 무엇인가요?"; render(); });
  await p.getByRole("button", {name:"회차 저장하고 새로 시작", exact:true}).click();
  const round = await p.evaluate(() => students[0].apps[0].mockHistory[0]);
  assert.equal(round.mode, "ai");
  assert.match(round.messages.at(-1).content, /피드백/);
  assert.equal(await p.evaluate(() => roundAnswers(students[0].apps[0].mockHistory[0]).length), 1);
  assert.deepEqual(await p.evaluate(() => students[0].apps[0].chat), []);
  await p.getByRole("button", {name:"연습 계속하기", exact:true}).click();
  assert.equal(await p.locator("#m-send").innerText(), "면접 시작");
});

test("저장 공간 부족 시 현재 문답과 초안을 지우지 않으며 큰 회차의 저장 크기 검사도 종료된다", async t => {
  const p = await open(t);
  await p.getByRole("button", {name:"회차 저장하고 새로 시작", exact:true}).click();
  assert.match(await p.locator("#round-status").innerText(), /아직 저장할 문답이나 교사 기록이 없습니다/);
  await p.locator("#p-input").fill("보존할 초안");
  await p.evaluate(() => {
    window.realStorageSet = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  });
  await p.getByRole("button", {name:"회차 저장하고 새로 시작", exact:true}).click();
  assert.equal(await p.locator("#p-input").inputValue(), "보존할 초안");
  assert.match(await p.locator("#round-status").innerText(), /현재 문답을 유지했습니다/);
  assert.equal(await p.evaluate(() => (students[0].apps[0].mockHistory || []).length), 0);
  await p.evaluate(() => {
    Storage.prototype.setItem = realStorageSet;
    col = {doc:()=>({set:async()=>{}})};
    students[0].apps[0].mockHistory = [{id:"large",number:1, mode:"rule", answers:[], teacher:{strengths:"가".repeat(90000), criteria:{}}}];
    students[0].apps[0].chat = Array.from({length:4}, () => ({role:"user", content:"기존 대화"}));
  });
  await p.getByRole("button", {name:"회차 저장하고 새로 시작", exact:true}).click();
  assert.match(await p.locator("#round-status").innerText(), /저장 공간이 부족합니다/);
  assert.equal(await p.locator("#p-input").inputValue(), "보존할 초안");
  assert.equal(await p.evaluate(() => students[0].apps[0].mockHistory.length), 1);
});

test("회차 삭제는 한 번 더 확인하며 삭제 후 회차 번호를 재사용하지 않는다", async t => {
  const p = await open(t);
  await p.locator("#p-input").fill("첫 회차 초안");
  await p.getByRole("button", {name:"회차 저장하고 새로 시작", exact:true}).click();
  await p.getByRole("button", {name:"이 회차 삭제", exact:true}).click();
  assert.equal(await p.evaluate(() => students[0].apps[0].mockHistory.length), 1);
  await p.getByRole("button", {name:"이 회차 삭제 확인", exact:true}).click();
  assert.equal(await p.evaluate(() => students[0].apps[0].mockHistory.length), 0);
  await p.getByRole("button", {name:"연습 계속하기", exact:true}).click();
  await p.locator("#p-input").fill("두 번째 회차 초안");
  await p.getByRole("button", {name:"회차 저장하고 새로 시작", exact:true}).click();
  assert.equal(await p.evaluate(() => students[0].apps[0].mockHistory[0].number), 2);
});
