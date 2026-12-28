#import "Spaces.h"
#import <Carbon/Carbon.h>
#import <sys/stat.h>

// Only a persistent random window identifier (never a thread or session ID).
static NSString *marker(NSString *title) {
    if (![title isKindOfClass:NSString.class] || ![title hasSuffix:@"]"]) return nil;
    NSRange token=[title rangeOfString:@" [T3W:" options:NSBackwardsSearch];
    if (token.location==NSNotFound) return nil;
    NSUInteger start=NSMaxRange(token);
    NSUInteger len=title.length-start-1;
    if (len!=4 && len!=36) return nil;
    NSString *key=[title substringWithRange:NSMakeRange(start,len)];
    if ([key isEqual:@"main"]) return key;
    NSUUID *uuid=[[NSUUID alloc] initWithUUIDString:key];
    if (!uuid || ![uuid.UUIDString.lowercaseString isEqual:key.lowercaseString] ||
        [key characterAtIndex:14]!='4' || [@"89ab" rangeOfString:[key.lowercaseString substringWithRange:NSMakeRange(19,1)]].location==NSNotFound) return nil;
    return key.lowercaseString;
}

static BOOL safeRole(NSString *role,unsigned *webAreas) {
    if (![role isKindOfClass:NSString.class]) return NO;
    if ([role isEqual:@"AXWebArea"]) return ++*webAreas==1;
    return [@[@"AXGroup",@"AXScrollArea",@"AXButton",@"AXLink",@"AXStaticText",
               @"AXImage",@"AXRadioButton",@"AXCheckBox",@"AXList",@"AXRow",@"AXCell",
               @"AXSplitGroup",@"AXToolbar",@"AXTabGroup",@"AXOutline",@"AXTable"] containsObject:role];
}
static BOOL rEvent(CGEventType type,CGEventRef e) {
    return (type==kCGEventKeyDown || type==kCGEventKeyUp) &&
        CGEventGetIntegerValueField(e,kCGKeyboardEventKeycode)==kVK_ANSI_R;
}
// No event posting. Modify the existing message addressed to this PID in place.
static void route(CGEventType type,CGEventRef e,BOOL front,NSString *key,BOOL *held) {
    if (!rEvent(type,e)) return;
    CGEventFlags flags=CGEventGetFlags(e);
    CGEventFlags relevant=kCGEventFlagMaskCommand|kCGEventFlagMaskControl|kCGEventFlagMaskAlternate|
        kCGEventFlagMaskShift|kCGEventFlagMaskSecondaryFn|kCGEventFlagMaskNumericPad;
    BOOL down=type==kCGEventKeyDown;
    if (down && !CGEventGetIntegerValueField(e,kCGKeyboardEventAutorepeat))
        *held=front && key && (flags&relevant)==kCGEventFlagMaskCommand;
    if (down && (flags&relevant)!=kCGEventFlagMaskCommand) *held=NO;
    if (front && key && *held) CGEventSetFlags(e,flags|kCGEventFlagMaskAlternate|kCGEventFlagMaskShift);
    if (!down || !front || !key) *held=NO;
}

static BOOL sensible(CGRect r) {
    return isfinite(r.origin.x) && isfinite(r.origin.y) && fabs(r.origin.x)<100000 &&
           fabs(r.origin.y)<100000 && r.size.width>=100 && r.size.height>=70 &&
           r.size.width<=32768 && r.size.height<=32768;
}
static NSString *screenID(NSScreen *screen) {
    NSNumber *n=screen.deviceDescription[@"NSScreenNumber"];
    if (!n) return nil;
    CFUUIDRef uuid=CGDisplayCreateUUIDFromDisplayID(n.unsignedIntValue);
    if (!uuid) return nil;
    NSString *result=CFBridgingRelease(CFUUIDCreateString(NULL,uuid));
    CFRelease(uuid);
    return result;
}
// Convert AppKit bottom-left points to global AX top-left points.
static CGRect globalRect(NSRect f) {
    f.origin.y=NSMaxY(NSScreen.screens.firstObject.frame)-NSMaxY(f);
    return f;
}
static NSScreen *screenFor(CGRect r) {
    if (!sensible(r)) return nil;
    NSScreen *best=nil;
    CGFloat area=0;
    for (NSScreen *screen in NSScreen.screens) {
        CGRect visible=globalRect(screen.visibleFrame);
        CGRect title=CGRectIntersection(visible,CGRectMake(r.origin.x,r.origin.y,r.size.width,32));
        if (title.size.width<80 || title.size.height<16) continue;
        CGRect i=CGRectIntersection(visible,r);
        CGFloat overlap=i.size.width*i.size.height;
        if (overlap>area) { best=screen; area=overlap; }
        else if (overlap==area) best=nil;
    }
    return best;
}
static BOOL reachable(CGRect r) { return screenFor(r)!=nil; }
static BOOL correctDisplay(NSDictionary *desk,NSString *uuid) {
    NSString *display=desk[@"display"];
    return uuid && display && ([display isEqual:@"Main"] || [display caseInsensitiveCompare:uuid]==NSOrderedSame);
}
static BOOL closeFrame(CGRect a,CGRect b) {
    return fabs(a.origin.x-b.origin.x)<=2 && fabs(a.origin.y-b.origin.y)<=2 &&
        fabs(a.size.width-b.size.width)<=2 && fabs(a.size.height-b.size.height)<=2;
}
// Electron may enforce a larger minimum width after a display change.
// Only accept that adjustment at the requested origin on the same screen.
static BOOL placedFrame(CGRect actual,CGRect requested) {
    if (!sensible(actual) || !sensible(requested)) return NO;
    if (closeFrame(actual,requested)) return YES;
    NSScreen *screen=screenFor(requested);
    if (!screen || screenFor(actual)!=screen || actual.size.width<requested.size.width ||
        actual.size.width>requested.size.width+128) return NO;
    requested.size.width=actual.size.width;
    return closeFrame(actual,requested);
}
static NSDictionary *record(NSDictionary *desk, CGRect r) {
    NSScreen *screen=screenFor(r);
    NSString *uuid=screenID(screen);
    if (!correctDisplay(desk,uuid)) return nil;
    CGPoint origin=globalRect(screen.frame).origin;
    return @{@"space":desk[@"space"],@"display":desk[@"display"],
             @"screen":uuid,@"originX":@(origin.x),@"originY":@(origin.y),
             @"x":@(r.origin.x),@"y":@(r.origin.y),@"width":@(r.size.width),@"height":@(r.size.height)};
}
static CGRect bounds(NSDictionary *row) {
    return CGRectMake([row[@"x"] doubleValue],[row[@"y"] doubleValue],
                      [row[@"width"] doubleValue],[row[@"height"] doubleValue]);
}
static CGRect resolveFrame(NSDictionary *row) {
    CGRect r=bounds(row);
    NSString *uuid=row[@"screen"];
    if (!correctDisplay(row,uuid)) return CGRectNull;
    for (NSScreen *screen in NSScreen.screens) {
        if (![screenID(screen) isEqual:uuid]) continue;
        CGRect f=globalRect(screen.frame);
        r.origin.x+=f.origin.x-[row[@"originX"] doubleValue];
        r.origin.y+=f.origin.y-[row[@"originY"] doubleValue];
        return screenFor(r)==screen ? r : CGRectNull;
    }
    return CGRectNull;
}
static NSMutableDictionary *readState(NSString *path) {
    struct stat st;
    if (lstat(path.fileSystemRepresentation,&st)!=0)
        return errno==ENOENT ? [NSMutableDictionary dictionary] : nil;
    if (!S_ISREG(st.st_mode) || st.st_uid!=getuid() || (st.st_mode&077) || st.st_size>1024*1024) return nil;
    NSData *data=[NSData dataWithContentsOfFile:path];
    id obj=data?[NSJSONSerialization JSONObjectWithData:data options:0 error:nil]:nil;
    if (![obj isKindOfClass:NSDictionary.class] || ![obj[@"version"] isEqual:@2] ||
        ![obj[@"windows"] isKindOfClass:NSDictionary.class]) return nil;
    NSDictionary *rows=obj[@"windows"];
    for (NSString *key in rows) {
        NSDictionary *row=rows[key];
        if (![marker([NSString stringWithFormat:@" [T3W:%@]",key]) isEqual:key] ||
            ![row isKindOfClass:NSDictionary.class] || row.count!=9 ||
            ![row[@"screen"] isKindOfClass:NSString.class] ||
            ![[NSUUID alloc] initWithUUIDString:row[@"screen"]] ||
            ![row[@"space"] isKindOfClass:NSString.class] || ![row[@"display"] isKindOfClass:NSString.class]) return nil;
        for (NSString *field in @[@"x",@"y",@"width",@"height",@"originX",@"originY"])
            if (![row[field] isKindOfClass:NSNumber.class]) return nil;
        if (!sensible(bounds(row))) return nil;
    }
    return rows.mutableCopy;
}
static BOOL saveState(NSString *path,NSDictionary *rows) {
    NSData *data=[NSJSONSerialization dataWithJSONObject:@{@"version":@2,@"windows":rows}
        options:NSJSONWritingSortedKeys error:nil];
    return data.length>0 && data.length<=1024*1024 && [data writeToFile:path options:NSDataWritingAtomic error:nil];
}
static BOOL atTarget(NSNumber *wid,NSDictionary *target) {
    NSDictionary *desk=desktop(desktops(),wid);
    return [desk[@"space"] isEqual:target[@"space"]] && [desk[@"display"] isEqual:target[@"display"]];
}
// AX coordinates are top-left, in points. Place first while the window is still
// accessible. Never select a desktop, raise the window, or recreate a deleted Space.
static BOOL restore(NSNumber *wid,NSDictionary *target,BOOL (^sameWindow)(void),
                    BOOL (^applyFrame)(CGRect)) {
    NSArray *all=desktops();
    NSDictionary *dest=lookup(all,@"space",target[@"space"]);
    NSDictionary *current=desktop(all,wid);
    CGRect resolved=resolveFrame(target);
    if (!dest || ![dest[@"display"] isEqual:target[@"display"]] || !current ||
        (![dest isEqual:current] && !moveSupported()) ||
        !sensible(resolved) || !sameWindow() || !applyFrame(resolved)) return NO;
    // On displays with separate Spaces the normal AX frame change must
    // establish display ownership first. Never bridge across display IDs.
    if (atTarget(wid,target)) return YES;
    return sameWindow() && submitMove(wid,target);
}

// A listed window must pass the normal AX checks before it can be
// tracked again. A missing title read alone does not revoke its identity.
static NSString *observedMarker(NSString *title) {
    return [title isKindOfClass:NSString.class] ? (marker(title) ?: @"") : nil;
}
static void observeListed(NSNumber *wid, NSString *key, NSMutableDictionary *seen,
                          NSMutableDictionary *waiting, NSMutableSet *tracked) {
    [tracked removeObject:wid];
    if (!key) return; // nil is unknown, an empty string confirms marker removal.
    for (NSString *old in [seen allKeysForObject:wid]) {
        if ([old isEqual:key]) continue;
        [seen removeObjectForKey:old];
        [waiting removeObjectForKey:old];
    }
}
static BOOL finishObservation(NSNumber *wid, NSString *expected, NSString *actual, BOOL valid,
                              NSMutableDictionary *seen, NSMutableDictionary *waiting, NSMutableSet *tracked) {
    observeListed(wid,actual,seen,waiting,tracked);
    if (!valid || ![expected isEqual:actual] || ![seen[expected] isEqual:wid]) return NO;
    [tracked addObject:wid];
    return YES;
}
// If a listed window cannot be identified, require a fresh positive AX
// observation before trusting any previous eligibility, even on later scans.
static void invalidateIncompleteScan(NSMutableSet *tracked, BOOL complete) {
    if (!complete) [tracked removeAllObjects];
}
static BOOL maySampleBackground(NSNumber *wid, NSSet *tracked, NSSet *listed, BOOL complete) {
    return complete && [tracked containsObject:wid] && ![listed containsObject:wid];
}

// AX can omit windows on inactive Spaces. Only follow a window previously
// identified by AX in this process, with the same owner and unchanged frame.
static NSDictionary *backgroundRecord(pid_t pid,NSNumber *wid,NSDictionary *previous,NSArray *all) {
    if (!wid || !previous || pid<=0) return nil;
    NSDictionary *desk=desktop(all,wid);
    if (!desk || [desk[@"active"] boolValue] || [desk[@"space"] isEqual:previous[@"space"]] ||
        ![desk[@"display"] isEqual:previous[@"display"]]) return nil;
    NSArray *rows=CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionIncludingWindow,wid.unsignedIntValue));
    if (rows.count!=1) return nil;
    NSDictionary *r=rows.firstObject;
    if (![r[@"kCGWindowOwnerPID"] isEqual:@(pid)] || ![r[@"kCGWindowNumber"] isEqual:wid] ||
        ![r[@"kCGWindowLayer"] isEqual:@0] || [r[@"kCGWindowIsOnscreen"] boolValue]) return nil;
    CGRect frame;
    NSDictionary *rect=r[@"kCGWindowBounds"];
    if (![rect isKindOfClass:NSDictionary.class] ||
        !CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)rect,&frame) ||
        !closeFrame(frame,bounds(previous))) return nil;
    NSDictionary *now=record(desk,frame);
    if (![now[@"screen"] isEqual:previous[@"screen"]] || !atTarget(wid,desk)) return nil;
    return now;
}

// Dock menus are rebuilt from live membership. Never use a saved Space or
// the order of the Dock's native window list to infer current ownership.
static NSDictionary *menuSpace(NSArray *all,NSString *screen) {
    NSDictionary *only=lookup(all,@"active",@YES);
    if (only && [only[@"display"] isEqual:@"Main"]) return only;
    if (!screen.length) return nil;
    NSMutableArray *matches=[NSMutableArray array];
    for (NSDictionary *d in all)
        if ([d[@"active"] boolValue] && [d[@"display"] caseInsensitiveCompare:screen]==NSOrderedSame)
            [matches addObject:d];
    return matches.count==1 ? matches.firstObject : nil;
}
static NSString *menuTitle(NSString *title,NSString *key,NSDictionary *current,NSDictionary *desk) {
    if (!current || ![desk isEqual:current] || ![marker(title) isEqual:key]) return nil;
    NSString *name=[title substringToIndex:[title rangeOfString:@" [T3W:" options:NSBackwardsSearch].location];
    return name.length ? name : @"T3 Code";
}
static BOOL plainSecondary(CGEventType type,CGEventFlags flags) {
    return type==kCGEventRightMouseDown && !(flags & (kCGEventFlagMaskAlternate|kCGEventFlagMaskCommand|
        kCGEventFlagMaskControl|kCGEventFlagMaskShift|kCGEventFlagMaskSecondaryFn));
}
