// Minecraftの代わりをする模擬環境。Minecraftを起動せずに、ゲームのスクリプトをNode.jsで動かす。
// run_tests.mjs と sim_bots.mjs が使う。画面の見た目、ブロックの見た目、モデル、実際の重さは調べられない。
// Node.js 22.15以降が必要(registerHooksを使うため)。
import { registerHooks } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** ゲーム本体のスクリプトの場所。 */
export const DEFAULT_SCRIPTS = fileURLToPath(new URL("../testapia/scripts/", import.meta.url));

/** テストから中を見たり書き換えたりするための、模擬環境の状態。 */
export const E = (globalThis.__E = {
    restricted: false,
    queue: [],
    timeouts: [],
    chat: [],
    players: [],
    subs: {},
    cmds: {},
    errors: [],
});

// @minecraft/server の代わり。ゲームが使っている機能だけを、最小限の動きで置き換える。
const SERVER = `
const E=globalThis.__E; const deny=n=>{ if(E.restricted) throw new Error('restricted execution: '+n); };
const dp=()=>{const m=new Map();return{getDynamicProperty:k=>m.get(k),setDynamicProperty:(k,v)=>{v===undefined?m.delete(k):m.set(k,v);},m};};
const sig=(name)=>({subscribe:f=>{(E.subs[name]??=[]).push(f);return f;},unsubscribe(){}});
const sigs=pfx=>new Proxy({}, {get:(t,k)=>sig(pfx+k)});
const B=E.blocks=new Map(); const K=l=>Math.floor(l.x)+','+Math.floor(l.y)+','+Math.floor(l.z);
const block=(l)=>{const k=K(l);return {location:l,get typeId(){return B.get(k)??'minecraft:air';},permutation:{},setPermutation(p){const n=p?.n??'minecraft:air'; n==='minecraft:air'?B.delete(k):B.set(k,n);},setType(n){B.set(k,typeof n==='string'?n:n.id);},getComponent(){},isValid:true,isAir:!B.has(k)};};
export class BlockVolume{constructor(from,to){this.from=from;this.to=to;}}
const getBlocks=(v,{includeTypes})=>{const hit=[];for(let x=v.from.x;x<=v.to.x;x++)for(let y=v.from.y;y<=v.to.y;y++)for(let z=v.from.z;z<=v.to.z;z++)if(includeTypes.includes(B.get(x+','+y+','+z)??'minecraft:air'))hit.push({x,y,z});return{getBlockLocationIterator:()=>hit};};
const dim={id:'overworld',getBlock:l=>block(l),getBlocks,spawnParticle(){},playSound(){},runCommand(){deny('runCommand');return{successCount:1};},getEntities:()=>[],spawnEntity:()=>({id:'e',isValid:true,remove(){},setDynamicProperty(){},getDynamicProperty(){},addTag(){},teleport(){},setRotation(){},playAnimation(){},location:{x:0,y:0,z:0}}),heightRange:{min:-64,max:320}};
export class Player{constructor(id,name){this.id=id;this.name=name;this.typeId='minecraft:player';this.location={x:0,y:0,z:0};this.dimension=dim;this.playerPermissionLevel=2;this.sent=[];this.isValid=true;this.onScreenDisplay={setActionBar(){},setTitle(){}};Object.assign(this,dp());}
 sendMessage(t){this.sent.push(t);} runCommand(){deny('runCommand');return{successCount:1};} getComponent(){}}
export const PlayerPermissionLevel={Visitor:0,Member:1,Operator:2,Custom:3};
export const world={...dp(),getAllPlayers:()=>E.players,getPlayers:()=>E.players,sendMessage:t=>E.chat.push(t),getDimension:()=>dim,afterEvents:sigs('after.'),beforeEvents:sigs('before.'),primitiveShapesManager:{addText(){},removeText(){}}};
export const system={currentTick:1,run:f=>{E.queue.push(f);return 1;},runInterval:()=>1,runTimeout:(f,t)=>{E.timeouts.push(f);return 1;},clearRun(){},waitTicks:async()=>{},runJob(g){for(const _ of g);},afterEvents:sigs('sysafter.'),beforeEvents:sigs('sysbefore.')};
export class MolangVariableMap{setColorRGB(n,c){this[n]=c;}setFloat(n,v){this[n]=v;}}
export const BlockPermutation={resolve:n=>({n})}; export const CustomCommandStatus={Success:0,Failure:1}; export const CustomCommandParamType=new Proxy({}, {get:(t,k)=>k}); export const CommandPermissionLevel={Any:0};
export class ItemStack{constructor(id){this.typeId=id;}} export class TextPrimitive{constructor(location,text){this.location=location;this.text=text;} setText(t){this.text=t;} remove(){}}
`;

// @minecraft/server-ui の代わり。どの画面も、開くとすぐに閉じられた扱いになる。
const UI = `class F{title(){return this}body(){return this}button(){return this}button1(){return this}button2(){return this}textField(){return this}slider(){return this}toggle(){return this}dropdown(){return this}divider(){return this}label(){return this}header(){return this}show(){return Promise.resolve({canceled:true})}} export class ActionFormData extends F{} export class ModalFormData extends F{} export class MessageFormData extends F{} export const FormCancelationReason={UserBusy:'UserBusy'};`;

registerHooks({
    resolve(s, c, n) {
        if (s.startsWith("@minecraft/")) return { url: "stub:" + s, shortCircuit: true };
        return n(s, c);
    },
    load(u, c, n) {
        if (u === "stub:@minecraft/server") return { format: "module", shortCircuit: true, source: SERVER };
        if (u === "stub:@minecraft/server-ui") return { format: "module", shortCircuit: true, source: UI };
        if (u.startsWith("file:") && u.endsWith(".js"))
            return { format: "module", shortCircuit: true, source: fs.readFileSync(new URL(u), "utf8") };
        return n(u, c);
    },
});

/** 指定した場所のゲームのスクリプトを読み込む。 */
export async function load(dir = DEFAULT_SCRIPTS) {
    const L = (f) => import(pathToFileURL(path.join(dir, f)).href);
    const mc = await import("@minecraft/server");
    const [state, commands, turns, dip, civs, bots, prod, fac, adj, combat, ui] = await Promise.all(
        [
            "state.js",
            "commands.js",
            "turns.js",
            "diplomacy.js",
            "civs.js",
            "bots.js",
            "production.js",
            "facilities.js",
            "adjacency.js",
            "combat.js",
            "ui.js",
        ].map(L),
    );
    return { mc, state, commands, turns, dip, civs, bots, prod, fac, adj, combat, ui, L };
}

/** system.run で予約された処理を、たまっている分だけ実行する。 */
export const flush = () => {
    let n = 0;
    while (E.queue.length && n++ < 1000) E.queue.shift()();
};
