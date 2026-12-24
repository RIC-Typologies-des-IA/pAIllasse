/** Formal conversation-branch model.
 * Invariants: each source belongs to its declared parent's timeline; a branch
 * is the parent's prefix through that source plus its own turns; IDs define
 * identity and offsets are derived; deleting preserves the selected node and
 * removes later lane nodes and branches rooted in them.
 */
export function buildBranchReplayTimeline(turns, branch, branches = [], visiting = new Set()) {
 const allTurns=Array.isArray(turns)?turns:[],canonical=allTurns.filter(turn=>!turn.experiment?.branchId);
 if(!branch)return {turns:[],sourceIndex:0,sourcePosition:1,sourceSelectionCount:1,ownTurns:[],variantNodes:[],emptyMarker:null};
 if(visiting.has(branch.id))throw new Error("Cycle détecté dans la filiation des branches : "+branch.id);
 const nextVisiting=new Set(visiting);nextVisiting.add(branch.id);
 const parentId=branch.parentBranchId||"main";let parentTurns=canonical;
 if(parentId!=="main"){const parent=branches.find(item=>item.id===parentId);if(!parent)throw new Error("Branche parente introuvable : "+parentId);parentTurns=buildBranchReplayTimeline(allTurns,parent,branches,nextVisiting).turns;}
 const sourceIndex=parentTurns.findIndex(turn=>turn.id===branch.sourceTurnId);
 if(sourceIndex<0)throw new Error("Le message source "+String(branch.sourceTurnId||"(absent)")+" n'appartient pas à la lignée de la branche "+branch.id+".");
 const ownTurns=allTurns.filter(turn=>turn.experiment?.branchId===branch.id),prefix=parentTurns.slice(0,sourceIndex+1),sourcePosition=sourceIndex+1;
 const variantNodes=ownTurns.map((turn,index)=>({turn,position:sourcePosition+index+1,selectionCount:sourcePosition+index+1}));
 return {turns:[...prefix,...ownTurns],sourceIndex,sourcePosition,sourceSelectionCount:sourcePosition,ownTurns,variantNodes,emptyMarker:ownTurns.length?null:{position:sourcePosition+1,label:"Variante avortée : aucun échange produit"},contextTurnIds:prefix.slice(0,-1).map(turn=>turn.id)};
}
export function validateBranchGraph(turns,branches=[]){const ids=new Set();for(const branch of branches){if(!branch?.id||ids.has(branch.id))throw new Error("Identifiant de branche absent ou dupliqué.");ids.add(branch.id);}const timelines=new Map();for(const branch of branches)timelines.set(branch.id,buildBranchReplayTimeline(turns,branch,branches));return timelines;}
export function shouldReturnToParentBranch(branch,selectedCount,resolvedSourceIndex=null){if(!branch)return false;const sourceIndex=Math.max(0,Number(resolvedSourceIndex??branch.contextTurnIds?.length??branch.contextTurns?.length??0)||0);return Number(selectedCount)<=sourceIndex;}
export function shouldResumeBranchOnForward(branch,selectedCount,resolvedSourceIndex=null){if(!branch)return false;const sourceIndex=Math.max(0,Number(resolvedSourceIndex??branch.contextTurnIds?.length??branch.contextTurns?.length??0)||0);return Number(selectedCount)>=sourceIndex+1;}
