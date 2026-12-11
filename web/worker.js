self.onmessage = async event => {
  try {
    const response = await fetch('./browser_lpk.wasm');
    if (!response.ok) throw Error('Wasm 文件尚未构建，请执行构建脚本');
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
    const wasm = instance.exports;
    const data = new Uint8Array(event.data);
    const ptr = wasm.allocate(data.length);
    if (!ptr) throw Error('Wasm 内存分配失败');
    new Uint8Array(wasm.memory.buffer, ptr, data.length).set(data);
    wasm.build(ptr, data.length);
    wasm.deallocate(ptr, data.length);
    const result = new Uint8Array(wasm.memory.buffer, wasm.result_ptr(), wasm.result_len()).slice();
    if (wasm.result_error()) throw Error(new TextDecoder().decode(result));
    wasm.free_result();
    self.postMessage({ ok: true, bytes: result.buffer }, [result.buffer]);
  } catch (error) { self.postMessage({ ok: false, error: error.message }); }
};
