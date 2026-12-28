#import "WindowCore.h"
#import <unistd.h>
#define CHECK(expr) do {if(!(expr)){fprintf(stderr,"FAIL line %d %s\n",__LINE__,#expr); exit(1);}}while(0)
static NSTask *child;
static NSPipe *output,*commands;
static NSNumber *wid;
static NSArray *initial;
static pid_t front;
static void stable(void) {
    CHECK(front==NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier);
    CHECK([initial isEqual:desktops()]);
}
static NSString *reply(void) {
    NSData *d=output.fileHandleForReading.availableData;
    CHECK(d.length);
    return [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding];
}
static CGRect fixture(NSString *cmd) {
    [commands.fileHandleForWriting writeData:[cmd dataUsingEncoding:NSASCIIStringEncoding]];
    double x,y,w,h;
    CHECK(sscanf(reply().UTF8String,"%lf %lf %lf %lf",&x,&y,&w,&h)==4);
    return CGRectMake(x,y,w,h);
}
static void awaitSpace(NSDictionary *s) {
    for(int i=0;i<40;i++){
        stable();
        if(atTarget(wid,s))return;
        [NSThread sleepForTimeInterval:0.05];
    }
    CHECK(atTarget(wid,s));
}
static void openFixture(NSDictionary *start) {
    child=[NSTask new]; child.executableURL=[NSURL fileURLWithPath:@"./fixture"];
    output=[NSPipe pipe]; commands=[NSPipe pipe]; child.standardInput=commands; child.standardOutput=output;
    CHECK([child launchAndReturnError:nil]);
    wid=@(reply().intValue);
    CHECK(child.running && wid.intValue>0);
    // Do not assume the new process was launched on the active Space.
    for(int i=0;i<100 && !desktop(desktops(),wid);i++) {
        stable();
        [NSThread sleepForTimeInterval:0.05];
    }
    CHECK(child.running && desktop(desktops(),wid));
    if (!atTarget(wid,start)) {
        puts("SETUP placing synthetic fixture on source desktop");
        CHECK(submitMove(wid,start));
    }
    awaitSpace(start);
    printf("PASS native NSWindow received converted synthetic event, original did not match\n");
}
static void closeFixture(void) {
    [commands.fileHandleForWriting closeFile]; [child waitUntilExit];
    CHECK(child.terminationStatus==0);
    stable();
}
static void checks(void) {
    NSDictionary *base=@{@"type":@0,@"id64":@1,@"uuid":@""};
    NSArray *rows=ordinaryDesktops(@[@{@"Display Identifier":@"Main",@"Current Space":base,
        @"Spaces":@[base,@{@"type":@0,@"id64":@2,@"uuid":@""},
                    @{@"type":@0,@"id64":@1},@{@"type":@4,@"id64":@1,@"uuid":@""},
                    @{@"type":@0,@"id64":@1,@"uuid":@"invalid"}]},
        @{@"Display Identifier":@"external",@"Current Space":base,@"Spaces":@[base]}]);
    CHECK(rows.count==1 && [rows.firstObject[@"space"] isEqual:@"default:Main"]);
    CHECK([lookup(rows,@"active",@YES)[@"number"] isEqual:@1]);
    CHECK(!lookup([rows arrayByAddingObjectsFromArray:rows],@"space",@"default:Main"));
    NSDictionary *here=rows.firstObject;
    NSDictionary *away=@{@"number":@6,@"display":@"Main",@"active":@NO};
    CHECK([menuSpace(@[here,away],@"display") isEqual:here]);
    CHECK(!menuSpace(@[here,here],@"display"));
    NSDictionary *left=@{@"display":@"left",@"active":@YES};
    NSDictionary *right=@{@"display":@"right",@"active":@YES};
    CHECK([menuSpace(@[left,right],@"RIGHT") isEqual:right]);
    CHECK(!menuSpace(@[left,right],@"unknown"));
    CHECK(!menuSpace(@[left,left],@"left"));
    CHECK([menuTitle(@"Project [T3W:main]",@"main",here,here) isEqual:@"Project"]);
    CHECK(!menuTitle(@"Project [T3W:main]",@"main",here,away));
    CHECK(!menuTitle(@"Project [T3W:main]",@"main",nil,nil));
    CHECK(!menuTitle(@"Project [T3W:main]",@"changed",here,here));
    CHECK(!menuTitle(@"Project",@"main",here,here));
    CHECK(plainSecondary(kCGEventRightMouseDown,0));
    CHECK(!plainSecondary(kCGEventRightMouseDown,kCGEventFlagMaskAlternate));
    CHECK(!plainSecondary(kCGEventLeftMouseDown,0));
    puts("PASS Dock menu uses active Space, matching screen, verified titles and plain secondary clicks");
    CGRect request=CGRectMake(115,126,532,365);
    CHECK(placedFrame(CGRectMake(115,125,625,366),request));
    CHECK(!placedFrame(CGRectMake(115,125,700,366),request));
    CHECK(!placedFrame(CGRectMake(125,125,625,366),request));
    CHECK(!placedFrame(CGRectMake(115,125,625,380),request));
    CHECK(!placedFrame(CGRectNull,request));
    NSString *broken=[@"tmp" stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
    CHECK([@"bad" writeToFile:broken atomically:YES encoding:NSUTF8StringEncoding error:nil]);
    CHECK(!readState(broken));
    CHECK([@"bad" isEqual:[NSString stringWithContentsOfFile:broken encoding:NSUTF8StringEncoding error:nil]]);
    printf("PASS invalid state rejected and unchanged\n");
    NSString *token=@"0dc21ee5-a67a-4ce5-aaca-cb2cce3c3284";
    CHECK([marker(@"hidden [T3W:main]") isEqual:@"main"]);
    CHECK([marker(@"X [T3W:0DC21EE5-A67A-4CE5-AACA-CB2CCE3C3284]") isEqual:token]);
    for (NSString *s in @[@"",@"main",@"X[T3W:main]",@" [T3W:thread]",@" [T3W:main] x",@" [T3W:main]\n",@" [T3W:123]"])
        CHECK(!marker(s));
    NSMutableDictionary *seen=[@{token:@17} mutableCopy], *waiting=[@{token:@4} mutableCopy];
    NSMutableSet *tracked=[NSMutableSet setWithObject:@17];
    NSSet *missing=[NSSet set], *listed=[NSSet setWithObject:@17];
    CHECK(maySampleBackground(@17,tracked,missing,YES));
    CHECK(!maySampleBackground(@17,tracked,listed,YES));
    CHECK(!maySampleBackground(@17,tracked,missing,NO));
    // Minimized/fullscreen windows do not pass eligibility and are not re-added.
    observeListed(@17,nil,seen,waiting,tracked);
    CHECK(!maySampleBackground(@17,tracked,missing,YES) && seen[token] && waiting[token]);
    [tracked addObject:@17];
    observeListed(@17,@"main",seen,waiting,tracked);
    CHECK(!seen[token] && !waiting[token]);
    seen[@"main"]=@17;
    [tracked addObject:@17];
    CHECK([seen allKeysForObject:@17].count==1 && maySampleBackground(@17,tracked,missing,YES));
    observeListed(@17,@"",seen,waiting,tracked);
    CHECK(!seen[@"main"]);
    CHECK(!seen[token] && !waiting[token] && !maySampleBackground(@17,tracked,missing,YES));
    puts("PASS absent vs listed, incomplete scan, ineligible window, replaced and revoked markers");
    seen[token]=@17;
    CHECK(finishObservation(@17,token,token,YES,seen,waiting,tracked));
    CHECK(!finishObservation(@17,token,nil,YES,seen,waiting,tracked));
    CHECK(!maySampleBackground(@17,tracked,missing,YES) && seen[token]);
    CHECK(!finishObservation(@17,token,token,NO,seen,waiting,tracked));
    CHECK(!maySampleBackground(@17,tracked,missing,YES));
    waiting[token]=@4;
    CHECK(!finishObservation(@17,token,@"main",YES,seen,waiting,tracked));
    CHECK(!seen[token] && !waiting[token] && !maySampleBackground(@17,tracked,missing,YES));
    puts("PASS final AX rejection blocks next absent scan and clears replaced identity");
    seen[token]=@17;
    [tracked addObject:@17];
    invalidateIncompleteScan(tracked,NO);
    CHECK(!maySampleBackground(@17,tracked,missing,YES));
    observeListed(@17,token,seen,waiting,tracked);
    CHECK(!maySampleBackground(@17,tracked,missing,YES));
    CHECK(finishObservation(@17,token,token,YES,seen,waiting,tracked));
    invalidateIncompleteScan(tracked,YES);
    CHECK(maySampleBackground(@17,tracked,missing,YES));
    puts("PASS unknown number then rejected then missing requires fresh positive AX");
    waiting[token]=@(-1);
    NSString *sameTitle=[NSString stringWithFormat:@"T3 [T3W:%@]",token];
    CHECK(!finishObservation(@17,token,observedMarker(sameTitle),NO,seen,waiting,tracked));
    CHECK(seen[token] && waiting[token] && !maySampleBackground(@17,tracked,missing,YES));
    CHECK(!finishObservation(@17,token,observedMarker(@"T3 [T3W:main]"),NO,seen,waiting,tracked));
    CHECK(!seen[token] && !waiting[token] && !maySampleBackground(@17,tracked,missing,YES));
    puts("PASS fallback title revokes replaced identity without granting eligibility");
    unsigned webAreas=0;
    CHECK(safeRole(@"AXButton",&webAreas) && safeRole(@"AXWebArea",&webAreas));
    CHECK(!safeRole(@"AXWebArea",&webAreas));
    for (NSString *unsafe in @[@"AXTextField",@"AXTextArea",@"AXComboBox",@"AXTerminal",@"AXUnknown",@"AXSecureTextField"])
        CHECK(!safeRole(unsafe,&webAreas));
    CHECK(!marker(@" [T3W:0dc21ee5-a67a-1ce5-aaca-cb2cce3c3284]"));
    puts("PASS role filter excludes input, terminal, nested web views and ambiguous focus");
    BOOL held=NO;
    CGEventFlags cmd=kCGEventFlagMaskCommand, dest=cmd|kCGEventFlagMaskShift|kCGEventFlagMaskAlternate;
    CGEventRef e=CGEventCreateKeyboardEvent(NULL,kVK_ANSI_R,true);
    for(NSNumber *flags in @[@0,@(cmd|kCGEventFlagMaskControl),@(cmd|kCGEventFlagMaskShift),@(cmd|kCGEventFlagMaskAlternate),@(dest)]){
        CGEventSetFlags(e,flags.unsignedLongLongValue);
        route(kCGEventKeyDown,e,YES,@"main",&held);
        CHECK(CGEventGetFlags(e)==flags.unsignedLongLongValue && !held);
    }
    CGEventSetFlags(e,cmd);
    route(kCGEventKeyDown,e,NO,@"main",&held);
    CHECK(CGEventGetFlags(e)==cmd && !held);
    route(kCGEventKeyDown,e,YES,nil,&held);
    CHECK(CGEventGetFlags(e)==cmd && !held);
    CGEventSetIntegerValueField(e,kCGKeyboardEventKeycode,kVK_ANSI_T);
    route(kCGEventKeyDown,e,YES,@"main",&held);
    CHECK(CGEventGetFlags(e)==cmd && !held);
    CGEventSetIntegerValueField(e,kCGKeyboardEventKeycode,kVK_ANSI_R);
    route(kCGEventKeyDown,e,YES,@"main",&held);
    CHECK(CGEventGetFlags(e)==dest && held);
    CGEventSetIntegerValueField(e,kCGKeyboardEventAutorepeat,1);
    CGEventSetFlags(e,cmd);
    route(kCGEventKeyDown,e,YES,@"main",&held);
    CHECK(CGEventGetFlags(e)==dest && held);
    CGEventSetFlags(e,cmd);
    route(kCGEventKeyUp,e,YES,@"main",&held);
    CHECK(CGEventGetFlags(e)==dest && !held);
    CFRelease(e);
    CHECK(!reachable(CGRectMake(-99999,-99999,450,300)));
    CHECK(!lookup(@[@{@"space":@"a"},@{@"space":@"a"}],@"space",@"a"));
    printf("PASS suffix, UUID, missing tag, focus, modifiers, repeat, key-up, geometry, ambiguous Space\n");
}
static BOOL applyFixture(CGRect r) {
    NSString *cmd=[NSString stringWithFormat:@"%f %f %f %f\n",r.origin.x,r.origin.y,r.size.width,r.size.height];
    return closeFrame(fixture(cmd),r);
}
static void crossDisplay(NSDictionary *start,NSDictionary *other) {
    if (NSScreen.screens.count<2) { puts("SKIP cross-display: only one screen"); return; }
    NSScreen *a=NSScreen.screens.firstObject,*b=NSScreen.screens[1];
    CGRect source=globalRect(a.visibleFrame), dest=globalRect(b.visibleFrame);
    source=CGRectMake(source.origin.x+20,source.origin.y+32,400,280);
    dest=CGRectMake(dest.origin.x+32,dest.origin.y+40,420,285);
    if (!correctDisplay(start,screenID(a)) || !correctDisplay(other,screenID(b)) ||
        screenFor(dest)!=b || screenFor(source)!=a) {
        puts("SKIP cross-display: test needs two screens sharing ordinary Spaces"); return;
    }
    openFixture(start);
    CHECK(applyFixture(dest));
    CHECK(submitMove(wid,other));
    awaitSpace(other);
    NSDictionary *row=record(desktop(desktops(),wid),fixture(@"read\n"));
    CHECK([row[@"screen"] isEqual:screenID(b)]);
    NSString *path=[@"tmp" stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
    CHECK(saveState(path,@{@"main":row}));
    closeFixture();
    openFixture(start);
    CHECK(applyFixture(source) && screenFor(fixture(@"read\n"))==a);
    NSDictionary *saved=readState(path)[@"main"];
    CHECK([saved isEqual:row]);
    NSMutableDictionary *shift=saved.mutableCopy;
    shift[@"originX"]=@([saved[@"originX"] doubleValue]+32);
    shift[@"x"]=@([saved[@"x"] doubleValue]+32);
    CHECK(closeFrame(resolveFrame(shift),dest));
    shift[@"screen"]=NSUUID.UUID.UUIDString;
    CHECK(!restore(wid,shift,^BOOL{return YES;},^BOOL(CGRect r){(void)r;exit(6);}));
    CHECK(closeFrame(fixture(@"read\n"),source));
    CHECK(restore(wid,saved,^BOOL{return child.running;},^BOOL(CGRect r){return applyFixture(r);}));
    awaitSpace(saved);
    CGRect actual=fixture(@"read\n");
    CHECK(closeFrame(actual,dest) && screenFor(actual)==b);
    closeFixture();
    puts("PASS real cross-display and Space restore, simulated rearrangement and missing display");
}
int main(void) {@autoreleasepool{
    umask(077); loadAPIs(); doctor(); checks();
    initial=desktops();
    front=NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
    NSDictionary *start=lookup(initial,@"active",@YES),*other=nil;
    for(NSDictionary *s in initial) if(![s[@"active"] boolValue] && [s[@"display"] isEqual:start[@"display"]]) {other=s;break;}
    if(!front || !start || !other || !moveSupported()){puts("SKIP need one active desktop and a second ordinary Space on same display");return 77;}
    NSString *path=[@"tmp" stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
    openFixture(start);
    CHECK(closeFrame(fixture(@"115 126 532 365\n"),CGRectMake(115,126,532,365)));
    CHECK(submitMove(wid,other));
    awaitSpace(other);
    CGRect saved=fixture(@"read\n");
    CHECK(closeFrame(saved,CGRectMake(115,126,532,365)));
    NSDictionary *row=record(desktop(desktops(),wid),saved);
    NSDictionary *second=record(start,CGRectMake(150,165,480,275));
    NSString *uuid=NSUUID.UUID.UUIDString.lowercaseString;
    NSDictionary *rows=@{@"main":row,uuid:second};
    CHECK(row && saveState(path,rows));
    NSNumber *original=wid;
    closeFixture();
    printf("PASS saved background Space and geometry, first owner exited\n");
    openFixture(start);
    CHECK(![original isEqual:wid] && !closeFrame(fixture(@"read\n"),saved));
    CHECK(!atTarget(wid,row));
    NSDictionary *back=readState(path);
    CHECK([back isEqual:rows]);
    CHECK(![[NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil] containsString:@"private title"]);
    puts("PASS main and UUID state isolated, no window title on disk");
    NSDictionary *target=back[@"main"];
    CHECK([target isEqual:row]);
    NSMutableDictionary *missing=target.mutableCopy;
    missing[@"space"]=@"removed";
    CHECK(!restore(wid,missing,^BOOL{return YES;},^BOOL(CGRect r){(void)r;exit(3);}));
    performMove=NO;
    CHECK(!submitMove(wid,target));
    CHECK(!restore(wid,target,^BOOL{return YES;},^BOOL(CGRect r){(void)r;exit(5);}));
    puts("PASS unsupported bridge leaves both frame and Space untouched");
    CHECK(atTarget(wid,start));
    loadAPIs();
    CHECK(!restore(wid,target,^BOOL{return NO;},^BOOL(CGRect r){(void)r;exit(4);}));
    CHECK(restore(wid,target,^BOOL{return child.running;},^BOOL(CGRect r){
        NSString *cmd=[NSString stringWithFormat:@"%f %f %f %f\n",r.origin.x,r.origin.y,r.size.width,r.size.height];
        return closeFrame(fixture(cmd),r);
    }));
    awaitSpace(target);
    CHECK(closeFrame(fixture(@"read\n"),saved));
    [NSThread sleepForTimeInterval:0.35];
    CHECK(atTarget(wid,target));
    closeFixture();
    printf("PASS new PID and window, restored saved Space and frame, desktop and foreground unchanged\n");
    crossDisplay(start,other);
    printf("LIMIT fixture pipe for coordinates, synthetic event in process, no T3/AX/tap or event posting\n");
}}
