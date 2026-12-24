import test from "node:test";
import assert from "node:assert/strict";
import { buildBranchReplayTimeline, validateBranchGraph, shouldReturnToParentBranch, shouldResumeBranchOnForward } from "../src/branch-navigation.js";
import { removeConversationSubtree } from "../src/experiments.js";

const turn = (id, branchId = null) => ({ id, experiment: branchId ? { branchId } : null });
const fixture = () => {
  const turns = [turn("a"), turn("b"), turn("source"), turn("variant-1", "v1"), turn("variant-2", "v1")];
  const branch = { id: "v1", sourceTurnId: "source", sourceIndex: 2, contextTurnIds: ["a", "b"] };
  return { turns, branch };
};

test("branch replay contains shared context, source message, then variant messages exactly once", () => {
  const { turns, branch } = fixture();
  const timeline = buildBranchReplayTimeline(turns, branch);
  assert.deepEqual(timeline.turns.map(item => item.id), ["a", "b", "source", "variant-1", "variant-2"]);
  assert.equal(new Set(timeline.turns.map(item => item.id)).size, timeline.turns.length);
  assert.equal(timeline.sourcePosition, 3);
  assert.equal(timeline.sourceSelectionCount, 3);
  assert.deepEqual(timeline.variantNodes.map(node => [node.turn.id, node.position, node.selectionCount]), [
    ["variant-1", 4, 4], ["variant-2", 5, 5]
  ]);
  assert.equal(timeline.emptyMarker, null);
});

test("rewind crosses to the parent only before the source message", () => {
  const { branch } = fixture();
  for (let count = 0; count <= 2; count++) assert.equal(shouldReturnToParentBranch(branch, count), true);
  assert.equal(shouldReturnToParentBranch(branch, 3), false);
  assert.equal(shouldReturnToParentBranch(branch, 4), false);
});

test("aborted branch retains its selectable source and displays a non-selectable empty marker", () => {
  const turns = [turn("one"), turn("source")];
  const branch = { id: "aborted", sourceTurnId: "source", sourceIndex: 1, contextTurnIds: ["one"] };
  const timeline = buildBranchReplayTimeline(turns, branch);
  assert.deepEqual(timeline.turns.map(item => item.id), ["one", "source"]);
  assert.equal(timeline.sourceSelectionCount, 2);
  assert.deepEqual(timeline.emptyMarker, { position: 3, label: "Variante avortée : aucun échange produit" });
  assert.equal(timeline.variantNodes.length, 0);
});

test("nested branch replay uses the parent branch message as its source", () => {
  const turns = [turn("root"), turn("parent-source"), turn("parent-run", "parent"), turn("child-run", "child")];
  const branch = { id: "child", sourceTurnId: "parent-run", sourceIndex: 2, contextTurnIds: ["root", "parent-source"], parentBranchId: "parent" };
  const branches=[{id:"parent",parentBranchId:"main",sourceTurnId:"parent-source",contextTurnIds:["root"]},branch];
  const timeline = buildBranchReplayTimeline(turns, branch, branches);
  assert.deepEqual(timeline.turns.map(item => item.id), ["root", "parent-source", "parent-run", "child-run"]);
  assert.equal(timeline.sourceSelectionCount, 3);
  assert.equal(timeline.variantNodes[0].selectionCount, 4);
});

test("repeated forward/backward navigation preserves the same branch boundary", () => {
  const { branch } = fixture();
  for (let cycle = 0; cycle < 25; cycle++) {
    assert.equal(shouldReturnToParentBranch(branch, 2), true);
    assert.equal(shouldReturnToParentBranch(branch, 3), false);
    assert.equal(shouldReturnToParentBranch(branch, 4), false);
  }
});

test("forward replay resumes the remembered branch exactly when it reaches the source message", () => {
  const { branch } = fixture();
  for (let count = 0; count <= 2; count++) assert.equal(shouldResumeBranchOnForward(branch, count), false);
  assert.equal(shouldResumeBranchOnForward(branch, 3), true);
  assert.equal(shouldResumeBranchOnForward(branch, 4), true);
});


test("deleting a main-lane node removes that node, its suffix, and every fork rooted in that subtree",()=>{
 const turns=[turn("m0"),turn("m1"),turn("m2"),turn("m3"),turn("p1","p"),turn("p2","p"),turn("c1","c"),turn("c2","c"),turn("g1","g"),turn("s1","s"),turn("e1","early")];
 const state={branches:[
  {id:"p",parentBranchId:"main",sourceTurnId:"m2",turnIds:["rp1","rp2"]},
  {id:"c",parentBranchId:"p",sourceTurnId:"p1",turnIds:["rc1","rc2"]},
  {id:"g",parentBranchId:"c",sourceTurnId:"c1",turnIds:["rg1"]},
  {id:"s",parentBranchId:"main",sourceTurnId:"m1",turnIds:["rs1"]},
  {id:"early",parentBranchId:"main",sourceTurnId:"m0",turnIds:["re1"]}
 ],runs:[...["rp1","rp2"].map(id=>({id,branchId:"p"})),...["rc1","rc2"].map(id=>({id,branchId:"c"})),{id:"rg1",branchId:"g"},{id:"rs1",branchId:"s"},{id:"re1",branchId:"early"}],activeBranchId:"g"};
 const result=removeConversationSubtree(state,{branchId:"main",turnId:"m1",turns});
 assert.deepEqual(new Set(result.removedTurnIds),new Set(["m1","m2","m3","p1","p2","c1","c2","g1","s1"]));
 assert.deepEqual(new Set(result.removedBranchIds),new Set(["p","c","g","s"]));
 assert.deepEqual(new Set(result.removedRunIds),new Set(["rp1","rp2","rc1","rc2","rg1","rs1"]));
 assert.deepEqual(result.state.branches.map(x=>x.id),["early"]);
 assert.deepEqual(result.state.runs.map(x=>x.id),["re1"]);
 assert.equal(result.state.activeBranchId,"main");
 assert.equal(result.state.branches.some(x=>x.id==="early"),true);
});

test("deleting a branch node removes the selected node and its whole descendant subtree but preserves its parent and earlier sibling forks",()=>{
 const turns=[turn("m0"),turn("source"),turn("p1","p"),turn("p2","p"),turn("child1","child"),turn("child2","child"),turn("sibling1","sibling"),turn("grand1","grand"),turn("prior1","prior")];
 const state={branches:[
  {id:"p",parentBranchId:"main",sourceTurnId:"source",turnIds:["rp1","rp2"]},
  {id:"child",parentBranchId:"p",sourceTurnId:"p1",turnIds:["rc1","rc2"]},
  {id:"grand",parentBranchId:"child",sourceTurnId:"child1",turnIds:["rg1"]},
  {id:"sibling",parentBranchId:"p",sourceTurnId:"p1",turnIds:["rs1"]},
  {id:"prior",parentBranchId:"p",sourceTurnId:"source",turnIds:["rp0"]}
 ],runs:[{id:"rp0",branchId:"prior"},{id:"rp1",branchId:"p"},{id:"rp2",branchId:"p"},{id:"rc1",branchId:"child"},{id:"rc2",branchId:"child"},{id:"rg1",branchId:"grand"},{id:"rs1",branchId:"sibling"}],activeBranchId:"grand"};
 const result=removeConversationSubtree(state,{branchId:"p",turnId:"p1",turns});
 assert.deepEqual(new Set(result.removedTurnIds),new Set(["p1","p2","child1","child2","grand1","sibling1"]));
 assert.deepEqual(new Set(result.removedBranchIds),new Set(["child","grand","sibling"]));
 assert.deepEqual(new Set(result.removedRunIds),new Set(["rp1","rp2","rc1","rc2","rg1","rs1"]));
 assert.deepEqual(new Set(result.state.branches.map(x=>x.id)),new Set(["p","prior"]));
 assert.deepEqual(result.state.branches.find(x=>x.id==="p").turnIds,[]);
 assert.deepEqual(result.state.branches.find(x=>x.id==="prior").turnIds,["rp0"]);
 assert.deepEqual(result.state.runs.map(x=>x.id),["rp0"]);
 assert.equal(result.state.activeBranchId,"p");
});

test("deleting a leaf removes the leaf itself, with no special deletion mode",()=>{
 const turns=[turn("m0"),turn("source"),turn("p1","p"),turn("p2","p")];
 const state={branches:[{id:"p",parentBranchId:"main",sourceTurnId:"source",turnIds:["rp1","rp2"]}],runs:[{id:"rp1",branchId:"p"},{id:"rp2",branchId:"p"}],activeBranchId:"p"};
 const result=removeConversationSubtree(state,{branchId:"p",turnId:"p2",turns});
 assert.deepEqual(result.removedTurnIds,["p2"]);
 assert.deepEqual(result.removedRunIds,["rp2"]);
 assert.deepEqual(result.state.branches[0].turnIds,["rp1"]);
 assert.deepEqual(result.state.runs.map(x=>x.id),["rp1"]);
});

test("deleting the root node removes the entire conversation forest",()=>{
 const turns=[turn("root"),turn("a","a"),turn("b","b")];
 const state={branches:[{id:"a",parentBranchId:"main",sourceTurnId:"root",turnIds:["ra"]},{id:"b",parentBranchId:"a",sourceTurnId:"a",turnIds:["rb"]}],runs:[{id:"ra",branchId:"a"},{id:"rb",branchId:"b"}],activeBranchId:"b"};
 const result=removeConversationSubtree(state,{branchId:"main",turnId:"root",turns});
 assert.deepEqual(new Set(result.removedTurnIds),new Set(["root","a","b"]));
 assert.deepEqual(new Set(result.removedBranchIds),new Set(["a","b"]));
 assert.deepEqual(new Set(result.removedRunIds),new Set(["ra","rb"]));
 assert.equal(result.state.branches.length,0);
 assert.equal(result.state.runs.length,0);
});
test("deleted context turns cannot leave a stale source boundary or replay offset",()=>{
 const turns=[turn("kept-context"),turn("source"),turn("variant-1","v1"),turn("variant-2","v1")];
 const branch={id:"v1",sourceTurnId:"source",sourceIndex:4,contextTurnIds:["deleted-context","kept-context"]};
 const timeline=buildBranchReplayTimeline(turns,branch);
 assert.deepEqual(timeline.turns.map(item=>item.id),["kept-context","source","variant-1","variant-2"]);
 assert.equal(timeline.sourceIndex,1);
 assert.equal(timeline.sourceSelectionCount,2);
 assert.deepEqual(timeline.variantNodes.map(node=>node.selectionCount),[3,4]);
 assert.equal(shouldReturnToParentBranch(branch,1,timeline.sourceIndex),true);
 assert.equal(shouldReturnToParentBranch(branch,2,timeline.sourceIndex),false);
 assert.equal(shouldResumeBranchOnForward(branch,2,timeline.sourceIndex),true);
});


test("formal lineage derives nested context from the parent prefix, not stale cached offsets or context IDs",()=>{
 const turns=[turn("m1"),turn("m2"),turn("p1","parent"),turn("p2","parent"),turn("c1","child")];
 const parent={id:"parent",parentBranchId:"main",sourceTurnId:"m2",sourceIndex:99,contextTurnIds:["stale-id"]};
 const child={id:"child",parentBranchId:"parent",sourceTurnId:"p1",sourceIndex:0,contextTurnIds:["wrong-context"]};
 const graph=validateBranchGraph(turns,[parent,child]);
 assert.deepEqual(graph.get("parent").turns.map(x=>x.id),["m1","m2","p1","p2"]);
 assert.deepEqual(graph.get("child").turns.map(x=>x.id),["m1","m2","p1","c1"]);
 assert.equal(graph.get("child").sourceIndex,2);
 assert.equal(graph.get("child").sourceSelectionCount,3);
 assert.deepEqual(graph.get("child").variantNodes.map(x=>[x.turn.id,x.selectionCount]),[["c1",4]]);
});

test("a main-lane source node remains a main-lane selection even while its variant is active",()=>{
 const turns=[turn("root"),turn("source"),turn("variant","v1")];
 const branch={id:"v1",parentBranchId:"main",sourceTurnId:"source",contextTurnIds:["root"]};
 const main=turns.filter(x=>!x.experiment?.branchId);
 const clicked=main.findIndex(x=>x.id==="source");
 assert.equal(clicked+1,2);
 assert.equal(buildBranchReplayTimeline(turns,branch,[branch]).turns[clicked].id,"source");
});

test("formal graph validation rejects orphan sources, missing parents and cycles",()=>{
 assert.throws(()=>validateBranchGraph([turn("root")],[{id:"orphan",parentBranchId:"main",sourceTurnId:"missing"}]),/message source/);
 const turns=[turn("root"),turn("p","parent"),turn("c","child")];
 const parent={id:"parent",parentBranchId:"child",sourceTurnId:"c"};
 const child={id:"child",parentBranchId:"parent",sourceTurnId:"p"};
 assert.throws(()=>validateBranchGraph(turns,[parent,child]),/Cycle détecté/);
 assert.throws(()=>validateBranchGraph([turn("root")],[{id:"child",parentBranchId:"missing",sourceTurnId:"root"}]),/parente introuvable/);
});
