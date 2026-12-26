// ---------- a tiny protobuf writer ----------
type ProtoValue = { int: number } | { float: number } | { str: string } | { msg: Uint8Array } | { floats: number[] };

function varint(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  do {
    let byte = rest % 128;
    rest = Math.floor(rest / 128);
    if (rest > 0) byte |= 0x80;
    out.push(byte);
  } while (rest > 0);
  return out;
}

export function proto(fields: Array<[number, ProtoValue]>): Uint8Array {
  const out: number[] = [];
  for (const [number, value] of fields) {
    if ("int" in value) out.push(...varint(number * 8), ...varint(value.int));
    else if ("float" in value) {
      const bytes = new Uint8Array(4);
      new DataView(bytes.buffer).setFloat32(0, value.float, true);
      out.push(...varint(number * 8 + 5), ...bytes);
    } else {
      const body =
        "str" in value
          ? new TextEncoder().encode(value.str)
          : "msg" in value
            ? value.msg
            : new Uint8Array(new Float32Array(value.floats).buffer);
      out.push(...varint(number * 8 + 2), ...varint(body.length), ...body);
    }
  }
  return new Uint8Array(out);
}
