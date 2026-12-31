const code = { background: "#f5f5f5", padding: "1rem", overflow: "auto" };

export default function Home() {
  return (
    <main style={{ padding: "2rem", fontFamily: "system-ui", maxWidth: "720px" }}>
      <h1>OpenDART MCP Server</h1>
      <p>
        한국 금융감독원{" "}
        <a href="https://opendart.fss.or.kr/">OpenDART API</a>를 Claude에서 바로
        사용할 수 있는 MCP 서버입니다.
      </p>

      <h2>연결 방법</h2>
      <ol>
        <li>
          <a href="https://opendart.fss.or.kr/">opendart.fss.or.kr</a>에서 무료로
          API 인증키를 발급받습니다.
        </li>
        <li>
          <a href="https://claude.ai">claude.ai</a> &gt; Settings &gt;
          Connectors &gt; Add custom connector
        </li>
        <li>
          URL 입력: <code>https://your-project.vercel.app/api/mcp</code>
        </li>
        <li>
          인증 방식에서 API key를 고르고 인증키를 넣은 뒤, 보낼 머리글을{" "}
          <code>x-api-key</code>로 정합니다.
        </li>
      </ol>
      <p>API key를 고를 수 없으면 주소 끝에 인증키를 붙입니다.</p>
      <pre style={code}>https://your-project.vercel.app/api/mcp?opendart_key=YOUR_API_KEY</pre>
      <p>인증키는 요청마다 따로 쓰이고 서버에 저장되지 않습니다.</p>

      <h2>예전 도구 83개</h2>
      <p>2.0에서 도구 83개를 10개로 묶었고, 공시 원문, 국내 주가, 국내 임상시험을 보는 도구가 더 있습니다. 예전 도구를 쓰려면 주소에 tools=all을 붙입니다.</p>
      <pre style={code}>https://your-project.vercel.app/api/mcp?tools=all</pre>
    </main>
  );
}
